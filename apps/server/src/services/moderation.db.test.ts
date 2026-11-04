import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SYSTEM_NOTE_TAKEN_DOWN } from "@lnm/shared";
import { prisma } from "../lib/prisma";
import { mailQueue } from "../workers/queues";
import * as moderationService from "./moderation.service";

// The moderation DB suite (SAFE-03, 06-02) — the executable proof of the two
// irreversible actions' transactional semantics against the REAL Neon dev branch,
// pinned where they live (the service transactions, not the routes). Idioms copied
// from offer-accept.db.test.ts / report.db.test.ts: a unique suffix per run, a
// GUARDED afterAll cleanup (01-REVIEW CRITICAL CR-01 — a failed beforeAll must never
// wipe the shared dev branch), exact-count assertions on the bounded fan-out, and
// real-write assertions.
// Isolation (the one-real-service-per-file rule): Neon is this file's ONE real
// external service — the mail queue seam is stubbed (the moderation enqueues are
// recorded by the mock and asserted for the server-resolved recipient), the emitter
// seam no-ops without io, and no rate limit sits on the admin path.
vi.mock("../workers/queues", () => ({
  mailQueue: { add: vi.fn().mockResolvedValue(undefined) },
}));

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const adminEmail = `mod-db-admin-${suffix}@lnmiit.ac.in`;
const admin2Email = `mod-db-admin2-${suffix}@lnmiit.ac.in`;
const sellerEmail = `mod-db-seller-${suffix}@lnmiit.ac.in`;
const buyerAEmail = `mod-db-buyerA-${suffix}@lnmiit.ac.in`;
const buyerBEmail = `mod-db-buyerB-${suffix}@lnmiit.ac.in`;
const banTargetEmail = `mod-db-bantarget-${suffix}@lnmiit.ac.in`;
const usedEmails = [
  adminEmail,
  admin2Email,
  sellerEmail,
  buyerAEmail,
  buyerBEmail,
  banTargetEmail,
];
let adminId: string;
let admin2Id: string;
let sellerId: string;
let buyerAId: string;
let buyerBId: string;
let banTargetId: string;

let listingTId: string;
let roomT1Id: string;
let roomT2Id: string;
let reportTId: string;
let banListing1Id: string;
let banListing2Id: string;
let reportUId: string;

beforeAll(async () => {
  const [admin, admin2, seller, buyerA, buyerB, banTarget] = await Promise.all(
    [
      {
        email: adminEmail,
        role: "ADMIN" as const,
        displayName: null as string | null,
      },
      {
        email: admin2Email,
        role: "ADMIN" as const,
        displayName: null as string | null,
      },
      {
        email: sellerEmail,
        role: "STUDENT" as const,
        displayName: null as string | null,
      },
      {
        email: buyerAEmail,
        role: "STUDENT" as const,
        displayName: null as string | null,
      },
      {
        email: buyerBEmail,
        role: "STUDENT" as const,
        displayName: null as string | null,
      },
      {
        email: banTargetEmail,
        role: "STUDENT" as const,
        displayName: null as string | null,
      },
    ].map(({ email, role, displayName }) =>
      prisma.user.create({
        data: { email, role, displayName },
        select: { id: true },
      }),
    ),
  );
  adminId = admin.id;
  admin2Id = admin2.id;
  sellerId = seller.id;
  buyerAId = buyerA.id;
  buyerBId = buyerB.id;
  banTargetId = banTarget.id;

  // The takedown target with TWO chat rooms — the bounded note fan-out's proof surface.
  const listingT = await prisma.listing.create({
    data: {
      sellerId,
      slug: `mod-db-takedown-${suffix}`,
      title: "Takedown target listing",
      description: "Created by moderation.db.test.ts (takedown)",
      category: "MISC",
      price: 300_000,
      condition: "GOOD",
      hostel: "BH1",
    },
    select: { id: true },
  });
  listingTId = listingT.id;
  // Explicit stale hub clocks so the tx's updateMany stamp must ADVANCE them.
  const staleClock = new Date(Date.now() - 60_000);
  const [roomT1, roomT2] = await Promise.all(
    [buyerAId, buyerBId].map((buyerId) =>
      prisma.chatRoom.create({
        data: {
          listingId: listingTId,
          buyerId,
          sellerId,
          lastActivityAt: staleClock,
        },
        select: { id: true },
      }),
    ),
  );
  roomT1Id = roomT1.id;
  roomT2Id = roomT2.id;
  const reportT = await prisma.report.create({
    data: {
      reporterId: buyerAId,
      targetType: "LISTING",
      targetId: listingTId,
      reason: "SCAM_FRAUD",
      detail: "off-app payment request",
    },
    select: { id: true },
  });
  reportTId = reportT.id;

  // The ban target with TWO live listings (the D-11 untouched-catalog proof) and
  // live refresh-token rows (the purge proof).
  const [banListing1, banListing2] = await Promise.all(
    ["one", "two"].map((name) =>
      prisma.listing.create({
        data: {
          sellerId: banTargetId,
          slug: `mod-db-ban-${name}-${suffix}`,
          title: `Ban target listing ${name}`,
          description: `Created by moderation.db.test.ts (ban ${name})`,
          category: "MISC",
          price: 150_000,
          condition: "GOOD",
          hostel: "BH3",
        },
        select: { id: true },
      }),
    ),
  );
  banListing1Id = banListing1.id;
  banListing2Id = banListing2.id;
  await prisma.refreshToken.createMany({
    data: [1, 2].map((n) => ({
      userId: banTargetId,
      familyId: `mod-db-family-${suffix}-${n}`,
      tokenHash: `mod-db-hash-${suffix}-${n}`,
      expiresAt: new Date(Date.now() + 86_400_000),
    })),
  });
  const reportU = await prisma.report.create({
    data: {
      reporterId: buyerBId,
      targetType: "USER",
      targetId: banTargetId,
      reason: "HARASSMENT",
    },
    select: { id: true },
  });
  reportUId = reportU.id;
});

afterAll(async () => {
  // Fixture-guarded child-first cleanup: messages → rooms → listings (the RESTRICT
  // chain), then reports + audit rows, then the OTP/session rows and the users.
  if (sellerId || banTargetId) {
    const sellerIds = [sellerId, banTargetId].filter(
      (id) => typeof id === "string",
    );
    await prisma.message.deleteMany({
      where: { room: { listing: { sellerId: { in: sellerIds } } } },
    });
    await prisma.chatRoom.deleteMany({
      where: { listing: { sellerId: { in: sellerIds } } },
    });
    await prisma.listing.deleteMany({ where: { sellerId: { in: sellerIds } } });
  }
  const userIds = [
    adminId,
    admin2Id,
    sellerId,
    buyerAId,
    buyerBId,
    banTargetId,
  ].filter((id) => typeof id === "string");
  if (userIds.length > 0) {
    await prisma.report.deleteMany({ where: { reporterId: { in: userIds } } });
    await prisma.moderationAction.deleteMany({
      where: { adminId: { in: userIds } },
    });
    await prisma.otpCode.deleteMany({ where: { email: { in: usedEmails } } });
    await prisma.refreshToken.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await prisma.$disconnect();
});

describe("takedownListing (SAFE-03/D-09) on real Neon", () => {
  it("tombstones once with the moderatedAt marker, audits, system-notes EVERY room in ONE createMany, stamps clocks, flips OPEN reports — rooms intact", async () => {
    const messageCountBefore = await prisma.message.count({
      where: { room: { listingId: listingTId } },
    });
    const clocksBefore = await prisma.chatRoom.findMany({
      where: { listingId: listingTId },
      select: { id: true, lastActivityAt: true },
    });

    await moderationService.takedownListing(
      adminId,
      listingTId,
      "scam confirmed by screenshots",
    );

    // The tombstone + the D-09 marker distinguishing a takedown from a seller delete.
    const listing = await prisma.listing.findUnique({
      where: { id: listingTId },
      select: { deletedAt: true, moderatedAt: true },
    });
    expect(listing?.deletedAt).not.toBeNull();
    expect(listing?.moderatedAt).not.toBeNull();

    // The D-04 audit row carries the acting admin and the note.
    const action = await prisma.moderationAction.findFirst({
      where: {
        action: "TAKEDOWN",
        targetType: "LISTING",
        targetId: listingTId,
      },
    });
    expect(action).toMatchObject({
      adminId,
      note: "scam confirmed by screenshots",
    });

    // EVERY room of the listing gained exactly ONE sender-less SYSTEM note with the
    // single-sourced literal — and the createMany fan-out is the ONLY insert.
    const notes = await prisma.message.findMany({
      where: { room: { listingId: listingTId }, kind: "SYSTEM" },
      select: { roomId: true, senderId: true, body: true },
    });
    expect(notes).toHaveLength(2);
    expect(new Set(notes.map((note) => note.roomId))).toEqual(
      new Set([roomT1Id, roomT2Id]),
    );
    for (const note of notes) {
      expect(note.senderId).toBeNull();
      expect(note.body).toBe(SYSTEM_NOTE_TAKEN_DOWN);
      expect(note.body).toBe("This listing was removed by moderators");
    }
    // Rooms intact (D-09): the ChatRoom count is unchanged and the ONLY message
    // growth is the two notes — no deletion anywhere in the tx.
    expect(
      await prisma.chatRoom.count({ where: { listingId: listingTId } }),
    ).toBe(2);
    expect(
      await prisma.message.count({
        where: { room: { listingId: listingTId } },
      }),
    ).toBe(messageCountBefore + 2);
    // The hub clocks ADVANCED past their stale pre-takedown stamps.
    const clocksAfter = await prisma.chatRoom.findMany({
      where: { listingId: listingTId },
      select: { id: true, lastActivityAt: true },
    });
    for (const after of clocksAfter) {
      const before = clocksBefore.find((c) => c.id === after.id);
      expect(after.lastActivityAt.getTime()).toBeGreaterThan(
        before!.lastActivityAt.getTime(),
      );
    }
    // The listing's OPEN report flipped ACTIONED with resolvedAt in the SAME commit.
    const flipped = await prisma.report.findUnique({
      where: { id: reportTId },
      select: { status: true, resolvedAt: true },
    });
    expect(flipped?.status).toBe("ACTIONED");
    expect(flipped?.resolvedAt).not.toBeNull();

    // The D-13 email was enqueued with the SERVER-RESOLVED seller email (never
    // client-supplied) and the listing title.
    const takedownCalls = vi
      .mocked(mailQueue.add)
      .mock.calls.filter((call) => call[0] === "listing-takedown");
    expect(takedownCalls).toHaveLength(1);
    expect(takedownCalls[0]?.[1]).toMatchObject({
      kind: "listing-takedown",
      to: sellerEmail,
      listingTitle: "Takedown target listing",
    });
  });

  it("a SECOND takedown of the same listing answers 404 NOT_FOUND (the WHERE deletedAt IS NULL gate)", async () => {
    await expect(
      moderationService.takedownListing(adminId, listingTId, null),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
  });
});

describe("banUser (SAFE-03/D-10/D-11) on real Neon", () => {
  it("bumps tokenVersion by exactly 1, purges refresh rows, audits, flips OPEN USER-reports — and modifies ZERO Listing rows (D-11)", async () => {
    const before = await prisma.user.findUnique({
      where: { id: banTargetId },
      select: { tokenVersion: true, bannedAt: true },
    });
    expect(before?.bannedAt).toBeNull();
    const listingsBefore = await prisma.listing.findMany({
      where: { sellerId: banTargetId },
      select: { id: true, deletedAt: true, moderatedAt: true, status: true },
      orderBy: { id: "asc" },
    });
    expect(listingsBefore).toHaveLength(2);

    await moderationService.banUser(
      adminId,
      banTargetId,
      "repeated harassment",
    );

    // The D-10 pairing: bannedAt set, tokenVersion incremented by EXACTLY 1.
    const after = await prisma.user.findUnique({
      where: { id: banTargetId },
      select: { tokenVersion: true, bannedAt: true },
    });
    expect(after?.bannedAt).not.toBeNull();
    expect(after?.tokenVersion).toBe(before!.tokenVersion + 1);
    // The refresh purge — every live family died in the same commit.
    expect(
      await prisma.refreshToken.count({ where: { userId: banTargetId } }),
    ).toBe(0);
    // D-11: the banned user's listings are byte-identical — still live, no marker.
    const listingsAfter = await prisma.listing.findMany({
      where: { sellerId: banTargetId },
      select: { id: true, deletedAt: true, moderatedAt: true, status: true },
      orderBy: { id: "asc" },
    });
    expect(listingsAfter).toEqual(listingsBefore);
    // Each seeded listing individually: still AVAILABLE, tombstone-free, unstamped.
    for (const id of [banListing1Id, banListing2Id]) {
      expect(
        await prisma.listing.findUnique({
          where: { id },
          select: { deletedAt: true, moderatedAt: true, status: true },
        }),
      ).toMatchObject({
        deletedAt: null,
        moderatedAt: null,
        status: "AVAILABLE",
      });
    }
    // The D-04 BAN audit row.
    const action = await prisma.moderationAction.findFirst({
      where: { action: "BAN", targetType: "USER", targetId: banTargetId },
    });
    expect(action).toMatchObject({ adminId, note: "repeated harassment" });
    // The target's OPEN USER-report flipped ACTIONED in the same commit.
    const flipped = await prisma.report.findUnique({
      where: { id: reportUId },
      select: { status: true, resolvedAt: true },
    });
    expect(flipped?.status).toBe("ACTIONED");
    expect(flipped?.resolvedAt).not.toBeNull();
    // The ban-notice email rode the queue to the banned user's server-resolved address.
    const banCalls = vi
      .mocked(mailQueue.add)
      .mock.calls.filter((call) => call[0] === "ban-notice");
    expect(banCalls).toHaveLength(1);
    expect(banCalls[0]?.[1]).toMatchObject({
      kind: "ban-notice",
      to: banTargetEmail,
    });
  });

  it("rejects a DOUBLE ban with 409 CONFLICT and writes nothing new (the bannedAt-null WHERE gate)", async () => {
    const auditBefore = await prisma.moderationAction.count({
      where: { action: "BAN", targetId: banTargetId },
    });
    await expect(
      moderationService.banUser(adminId, banTargetId, null),
    ).rejects.toMatchObject({ status: 409, code: "CONFLICT" });
    expect(
      await prisma.moderationAction.count({
        where: { action: "BAN", targetId: banTargetId },
      }),
    ).toBe(auditBefore);
  });

  it("rejects banning an ADMIN-role target with 409 before any write (Pitfall 2)", async () => {
    await expect(
      moderationService.banUser(adminId, admin2Id, null),
    ).rejects.toMatchObject({ status: 409, code: "CONFLICT" });
    const admin2 = await prisma.user.findUnique({
      where: { id: admin2Id },
      select: { bannedAt: true, tokenVersion: true },
    });
    expect(admin2?.bannedAt).toBeNull();
    expect(
      await prisma.moderationAction.count({
        where: { action: "BAN", targetId: admin2Id },
      }),
    ).toBe(0);
  });

  it("rejects SELF-ban with 409 and a missing target with 404", async () => {
    await expect(
      moderationService.banUser(adminId, adminId, null),
    ).rejects.toMatchObject({ status: 409, code: "CONFLICT" });
    await expect(
      moderationService.banUser(adminId, `mod-db-missing-${suffix}`, null),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
  });
});
