import { SYSTEM_NOTE_TAKEN_DOWN } from "@lnm/shared";
import { AppError } from "../api/middleware/appError";
import { prisma } from "../lib/prisma";
import * as refreshRepo from "../repositories/refreshToken.repo";
import * as reportRepo from "../repositories/report.repo";
import { emitToRoom } from "../sockets/emitter";
import { mailQueue } from "../workers/queues";

// Moderation service (SAFE-02/SAFE-03, 06-02): the admin action engine over the
// 06-01 trust data plane. Controller-Service-Repository discipline — routes parse
// wire shapes, this file owns the action semantics, the repositories own the rows.
//
// THE HOUSE TRANSACTIONAL SHAPE (offer.service acceptOffer / 05-11 WR-04 precedent):
// every irreversible action is ONE bounded interactive transaction — advisory in-tx
// reads shape labels and error copy only (the WHERE is the gate: a 0-row conditional
// update is the conflict/missing signal), the fan-out is bounded to ONE createMany
// (system notes) + ONE updateMany (room clocks) at any room count (the 2N+6
// round-trips of a per-room loop approach Prisma 7's 5s P2028 tx cliff), and every
// network-y emission happens strictly AFTER the commit and is best-effort (try/catch —
// a Redis outage degrades to a log line and can never fail a committed action; the
// notifyOfflineSafe rule). The audit row (D-04) is created ONLY inside an action
// transaction — no code path anywhere updates or deletes ModerationAction rows
// (append-only by construction, T-06-05).
//
// ROOMS STAY INTACT (D-09): takedown tombstones the LISTING row only — no ChatRoom or
// Message row is ever deleted anywhere in this service. Member surfaces keep their
// tombstone filters (detail/history/hub 404 or drop the room server-side); the /mine
// widening that surfaces the owner's "Taken down" stamp is 06-03/06-05 work.

const LISTING_NOT_FOUND_MESSAGE = "Listing not found.";
const USER_NOT_FOUND_MESSAGE = "User not found.";
const REPORT_NOT_FOUND_MESSAGE = "Report not found.";
const REPORT_RESOLVED_MESSAGE = "Report already resolved.";
const BAN_CONFLICT_MESSAGE = "That account cannot be banned.";

/**
 * Dismiss one report (SAFE-02): the admin closes an OPEN case without action. ONE
 * transaction — the conditional report.updateMany (WHERE id AND status OPEN) is the
 * gate (count 0 = already ACTIONED/DISMISSED → 409 CONFLICT), and its own
 * ModerationAction DISMISSED row lands in the SAME commit so the queue's resolved
 * byline attributes every disposition (D-04). The missing-report case 404s from the
 * advisory pre-read (same NOT_FOUND shape as deleteListing's count-0 gate).
 */
export async function dismissReport(
  adminId: string,
  reportId: string,
): Promise<void> {
  const report = await prisma.report.findUnique({
    where: { id: reportId },
    select: { targetType: true, targetId: true },
  });
  if (!report) {
    throw new AppError(404, "NOT_FOUND", REPORT_NOT_FOUND_MESSAGE);
  }
  await prisma.$transaction(async (tx) => {
    const dismissed = await tx.report.updateMany({
      where: { id: reportId, status: "OPEN" },
      data: { status: "DISMISSED", resolvedAt: new Date() },
    });
    if (dismissed.count === 0) {
      throw new AppError(409, "CONFLICT", REPORT_RESOLVED_MESSAGE);
    }
    await tx.moderationAction.create({
      data: {
        adminId,
        action: "DISMISSED",
        targetType: report.targetType,
        targetId: report.targetId,
        note: null, // a dismissal carries no note input (06-UI-SPEC: no confirmation)
      },
    });
  });
}

/**
 * Take down one listing (SAFE-03/D-09): ONE bounded transaction — (1) advisory in-tx
 * read (the seller's email + title feed the post-commit D-13 email; the WHERE gates
 * below are the correctness checks), (2) the tombstone: listing.updateMany WHERE
 * { id, deletedAt: null } → { deletedAt, moderatedAt } — no sellerId (the ADMIN is
 * the actor), count 0 covers missing AND already-tombstoned as the same 404
 * NOT_FOUND (the deleteListing shape), so a second takedown idempotently 404s and
 * the WHERE is the gate, (3) the D-04 TAKEDOWN audit row, (4) the room-id read,
 * (5) ONE createMany inserting the sender-less SYSTEM note (SYSTEM_NOTE_TAKEN_DOWN)
 * into EVERY chat room of the listing — never a per-room create loop (05-11
 * superseded shape), (6) ONE updateMany stamping every room's lastActivityAt,
 * (7) the target's OPEN reports flip ACTIONED with resolvedAt (same commit).
 * AFTER commit, best-effort (D-13): the seller email rides the mail queue as the new
 * "listing-takedown" kind inside try/catch, and each touched room gets ONE
 * invalidate-only chat:refresh with the new "moderation" reason (clients re-fetch
 * history and see the committed note). Zero Cloudinary destroys (the tombstone keeps
 * assets — the referenced-set purge sweep owns cleanup).
 */
export async function takedownListing(
  adminId: string,
  listingId: string,
  note: string | null,
): Promise<void> {
  const now = new Date();
  const committed: {
    roomIds: string[];
    sellerEmail: string;
    listingTitle: string;
  } = await prisma.$transaction(async (tx) => {
    // (1) Advisory in-tx read — labels + the post-commit email inputs only.
    const listing = await tx.listing.findUnique({
      where: { id: listingId },
      select: { title: true, seller: { select: { email: true } } },
    });
    if (!listing) {
      throw new AppError(404, "NOT_FOUND", LISTING_NOT_FOUND_MESSAGE);
    }
    // (2) The tombstone — the WHERE IS the gate (id + not-already-tombstoned; no
    // sellerId because the admin is the actor — deleteListing drops it the other way).
    const tombstoned = await tx.listing.updateMany({
      where: { id: listingId, deletedAt: null },
      data: { deletedAt: now, moderatedAt: now },
    });
    if (tombstoned.count === 0) {
      throw new AppError(404, "NOT_FOUND", LISTING_NOT_FOUND_MESSAGE);
    }
    // (3) D-04: the append-only audit row.
    await tx.moderationAction.create({
      data: {
        adminId,
        action: "TAKEDOWN",
        targetType: "LISTING",
        targetId: listingId,
        note,
      },
    });
    // (4)-(6) The bounded D-13 fan-out (WR-04): TWO statements at any room count.
    const rooms = await tx.chatRoom.findMany({
      where: { listingId },
      select: { id: true },
    });
    const roomIds = rooms.map((room) => room.id);
    await tx.message.createMany({
      data: roomIds.map((roomId) => ({
        roomId,
        senderId: null, // SYSTEM notes are sender-less (D-03)
        kind: "SYSTEM",
        body: SYSTEM_NOTE_TAKEN_DOWN,
      })),
    });
    await tx.chatRoom.updateMany({
      where: { id: { in: roomIds } },
      data: { lastActivityAt: now },
    });
    // (7) The target's OPEN reports close WITH the action (same commit).
    await reportRepo.flipOpenReportsForTarget(tx, "LISTING", listingId);
    return {
      roomIds,
      sellerEmail: listing.seller.email,
      listingTitle: listing.title,
    };
  });

  // AFTER commit (Pitfall 5): best-effort emissions only — the seller email (D-13,
  // server-resolved from the seller row, never client-supplied) and one
  // invalidate-only chat:refresh per touched room (the "moderation" reason rides the
  // shared enum + the client invalidation map — shipped in the same commit, Pitfall 5).
  try {
    await mailQueue.add("listing-takedown", {
      kind: "listing-takedown",
      to: committed.sellerEmail,
      listingTitle: committed.listingTitle,
    });
  } catch (e) {
    console.error("takedown email enqueue failed (best-effort):", e);
  }
  for (const roomId of committed.roomIds) {
    emitToRoom(`chat:${roomId}`, "chat:refresh", {
      roomId,
      reason: "moderation",
    });
  }
}

/**
 * Ban one user (SAFE-03/D-10/D-11): ONE transaction — (1) advisory in-tx read (the
 * 404/409 labels + the post-commit email address; the guards below are the gates),
 * (2) the D-10 pairing: user.updateMany WHERE { id, bannedAt: null } → { bannedAt,
 * tokenVersion: { increment: 1 } } — the logoutEverywhere mechanism (requireAuth's
 * ver-mismatch rejection kills every access token at its next request, and the
 * refresh purge below kills rotation immediately; zero new session-kill
 * infrastructure), the bannedAt-null WHERE makes a concurrent/double ban lose as
 * count 0 → 409, (3) the refresh-token purge via the existing repo (tx-scoped),
 * (4) the D-04 BAN audit row, (5) the target's OPEN USER-reports flip ACTIONED.
 * The tx touches NO Listing row (D-11 — a ban kills access, not the catalog; each
 * listing is judged on its own merit via individual takedown).
 * Pitfall 2 guardrails reject BEFORE any write: self-ban (the caller's own id) and
 * admin-target bans (role ADMIN) are 409 CONFLICT — the UI merely hides these
 * buttons, the server re-checks. Post-commit: the ban-notice email is best-effort
 * (D-13 — sessions are dead; email is the only channel left). No socket emission for
 * bans.
 */
export async function banUser(
  adminId: string,
  targetUserId: string,
  note: string | null,
): Promise<void> {
  // Pitfall 2 (self): needs no DB read — the ids are enough to reject.
  if (targetUserId === adminId) {
    throw new AppError(409, "CONFLICT", BAN_CONFLICT_MESSAGE);
  }
  const now = new Date();
  let bannedEmail = "";
  await prisma.$transaction(async (tx) => {
    // (1) Advisory in-tx read — the 404/409 labels + the D-13 email input.
    const target = await tx.user.findUnique({
      where: { id: targetUserId },
      select: { email: true, role: true, bannedAt: true },
    });
    if (!target) {
      throw new AppError(404, "NOT_FOUND", USER_NOT_FOUND_MESSAGE);
    }
    if (target.role === "ADMIN" || target.bannedAt !== null) {
      throw new AppError(409, "CONFLICT", BAN_CONFLICT_MESSAGE);
    }
    // (2) The D-10 pairing — the WHERE IS the gate (a racing ban loses as count 0).
    const banned = await tx.user.updateMany({
      where: { id: targetUserId, bannedAt: null },
      data: { bannedAt: now, tokenVersion: { increment: 1 } },
    });
    if (banned.count === 0) {
      throw new AppError(409, "CONFLICT", BAN_CONFLICT_MESSAGE);
    }
    // (3) The refresh purge — both D-10 kill paths in the same commit.
    await refreshRepo.deleteAllForUser(targetUserId, tx);
    // (4) D-04: the append-only audit row.
    await tx.moderationAction.create({
      data: {
        adminId,
        action: "BAN",
        targetType: "USER",
        targetId: targetUserId,
        note,
      },
    });
    // (5) The target's OPEN USER-reports close WITH the ban.
    await reportRepo.flipOpenReportsForTarget(tx, "USER", targetUserId);
    bannedEmail = target.email;
  });

  // AFTER commit: the ban-notice email, best-effort (D-13) — fixed worker copy; the
  // admin's note and any reporter data never interpolate (SAFE-01).
  try {
    await mailQueue.add("ban-notice", { kind: "ban-notice", to: bannedEmail });
  } catch (e) {
    console.error("ban email enqueue failed (best-effort):", e);
  }
}
