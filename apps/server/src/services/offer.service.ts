import { Prisma } from "../generated/prisma/client";
import {
  SYSTEM_NOTE_RESERVED,
  offerMessageSchema,
  systemMessageSchema,
  type Message,
  type OfferStatus,
} from "@lnm/shared";
import { AppError } from "../api/middleware/appError";
import { limitOffer } from "../api/middleware/rateLimit";
import { prisma } from "../lib/prisma";
import * as chatRepo from "../repositories/chat.repo";
import { emitToRoom } from "../sockets/emitter";
import { conflictMessage } from "./listing.service";
import { notifyOfflineSafe } from "./chat.service";

// Offer service (CHAT-03, 05-02): the structured-offer engine over the 05-01 chat data
// plane. IDENTITY + 404 PARITY (T-05-01): every call is keyed on the route's req.user.id
// parameter and rides the same three-way membership gate as chat.service — a missing
// room, a tombstoned listing, and a non-participant all answer the SAME 404 NOT_FOUND.
//
// D-05/D-06 (either party authors, full counter loop): offers are authored by the buyer
// OR the seller (a counter is the seller's own amount sent back as a live offer card);
// the loop runs until someone accepts or declines flat — no expiry timers anywhere.
// D-08: offers are NEVER gated on the listing's price-negotiable flag (a social signal).
//
// D-07 (one live offer per room): the partial unique index offers_one_live_per_room
// (05-01 migration) is the DB-level serialization point — makeOffer's supersede
// transaction (UPDATE the room's live offer to non-PENDING → INSERT the new PENDING
// row) makes a racing duplicate insert fail with P2002, caught here and rethrown as
// 409 CONFLICT (the favorite.repo P2002-swallow shape; errorHandler's P2002→409 mapping
// stays the net for anything that leaks). The supersede status label rides the AUTHOR
// identity (UI-SPEC E8): the old author re-offering marks their own offer SUPERSEDED;
// a response to the OTHER party's live offer marks it COUNTERED.
//
// D-01/D-02/D-03 (the accept transaction): ONE prisma.$transaction chains the offer
// resolution (WHERE carries status PENDING + authorId not-accepter — self-accept and
// double-accept are 0-row conflicts), the listing's AVAILABLE→RESERVED edge (WHERE
// carries sellerId + status AVAILABLE + deletedAt null — composes the Phase 4
// TRANSITIONS discipline; acceptance is a commitment to sell, never a completed sale,
// and no edge in this flow ever writes SOLD/ARCHIVED), the auto-decline of every OTHER
// pending offer on the listing, and the sender-less system notes in every OTHER open
// room. A lost listing race throws INSIDE the transaction → the whole unit rolls back
// and the offer stays PENDING.
//
// ADVISORY-READ RULE (transitionListing discipline): opening reads shape UX (labels,
// error copy) and are NEVER the correctness check — every gate rides INSIDE the
// conditional WHEREs. AFTER-COMMIT EMIT RULE (Pitfall 5): the interactive transaction
// is strictly awaited with zero network calls inside; emitToRoom fans out strictly
// AFTER commit (a no-op while io is unwired).
// WR-02 (05-11): the notify path is error-contained — every post-commit notify call
// site rides chat.service's notifyOfflineSafe wrapper, so committed sends/accepts/
// declines never 500 on a Redis/mail outage (the optional email degrades to a log
// line; the wire outcome of a committed write is never influenced by the notify).

const NOT_FOUND_MESSAGE = "Chat room not found.";
const RACE_CONFLICT_MESSAGE =
  "That didn't go through — the offer or listing just changed.";

/**
 * The shared membership gate behind every offer call (T-05-01): one findRoomById read,
 * then the three-way parity check — missing row, tombstoned listing, and non-participant
 * all throw the SAME 404 NOT_FOUND (no existence leak). Mirrors chat.service's gate.
 */
async function requireRoomMember(userId: string, roomId: string) {
  const room = await chatRepo.findRoomById(roomId);
  if (
    !room ||
    room.listing.deletedAt !== null ||
    (room.buyerId !== userId && room.sellerId !== userId)
  ) {
    throw new AppError(404, "NOT_FOUND", NOT_FOUND_MESSAGE);
  }
  return room;
}

/**
 * CHAT-03 makeOffer (D-05/D-07/D-08/D-04): create the caller's new live offer and its
 * OFFER-kind card message in ONE interactive transaction — (1) supersede the room's
 * current live offer (status label per the author-identity rule), (2) insert the new
 * PENDING offer, (3) persist the OFFER message that carries it, (4) stamp the room's
 * hub clock (Pitfall 10). The D-04 gate (new offers only on AVAILABLE listings) and
 * the T-05-06 offer cap both run BEFORE the write (the service call-site rule). A
 * concurrent offer that wins the partial-index race surfaces as P2002 → 409 CONFLICT.
 * AFTER commit the committed rows map through the shared offerMessageSchema and fan
 * out as message:new; the payload IS the return value (server truth).
 */
export async function makeOffer(
  userId: string,
  roomId: string,
  amount: number,
): Promise<Message> {
  const room = await requireRoomMember(userId, roomId);
  // D-04: the gate read is advisory UX shaping (the room may race to RESERVED right
  // after this check — harmless: a room that exists is always usable, and the accept
  // transaction's listing WHERE is what actually guards the RESERVED edge).
  if (room.listing.status !== "AVAILABLE") {
    throw new AppError(409, "CONFLICT", conflictMessage(room.listing.status));
  }
  await limitOffer(userId);

  let created: {
    offer: {
      id: string;
      roomId: string;
      authorId: string;
      amount: number;
      status: string;
      createdAt: Date;
    };
    message: { id: string; createdAt: Date };
    counteredAuthorId: string | null;
  };
  try {
    created = await prisma.$transaction(async (tx) => {
      // (1) Advisory in-tx read: the current live offer's AUTHOR shapes the supersede
      // label (UI-SPEC E8) — never a correctness gate (the partial unique index is).
      // The same author identity selects the D-16 email variant below: superseding
      // ANOTHER party's live offer is a counter, and that old author is the one party
      // who must learn their number was answered.
      const live = await tx.offer.findFirst({
        where: { roomId, status: "PENDING" },
        select: { authorId: true },
      });
      const counteredAuthorId =
        live && live.authorId !== userId ? live.authorId : null;
      const supersedeStatus =
        counteredAuthorId !== null ? "COUNTERED" : "SUPERSEDED";
      await tx.offer.updateMany({
        where: { roomId, status: "PENDING" },
        data: { status: supersedeStatus },
      });
      // (2) The new live offer — offers_one_live_per_room backstops a racing duplicate.
      const offer = await tx.offer.create({
        data: {
          roomId,
          listingId: room.listingId,
          authorId: userId,
          amount,
          status: "PENDING",
        },
      });
      // (3) The card rides the room's message flow (body null — the card IS the content).
      const message = await tx.message.create({
        data: {
          roomId,
          senderId: userId,
          kind: "OFFER",
          body: null,
          offerId: offer.id,
        },
      });
      // (4) Hub clock (Pitfall 10) — offers count as events.
      await tx.chatRoom.update({
        where: { id: roomId },
        data: { lastActivityAt: new Date() },
      });
      return { offer, message, counteredAuthorId };
    });
  } catch (e) {
    if (!(
      e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002"
    )) {
      throw e;
    }
    // Lost the supersede race — a concurrent transaction's live offer won the index.
    throw new AppError(409, "CONFLICT", RACE_CONFLICT_MESSAGE);
  }

  const payload = offerMessageSchema.parse({
    id: created.message.id,
    roomId,
    createdAt: created.message.createdAt.toISOString(),
    kind: "OFFER",
    senderId: userId,
    body: null,
    offer: {
      id: created.offer.id,
      roomId: created.offer.roomId,
      authorId: created.offer.authorId,
      amount: created.offer.amount,
      status: created.offer.status as OfferStatus, // server writes only the shared value set
      createdAt: created.offer.createdAt.toISOString(),
    },
  });
  emitToRoom(`chat:${roomId}`, "message:new", payload);
  // D-16 (05-05): the other party learns the new number through the room's
  // first-then-quiet state — the countered variant when we answered THEIR live offer
  // (ONE email to the old author, never a received+countered duplicate pair), the
  // received variant for a fresh offer or a superseded own re-offer. Sender identity
  // resolves server-side with the generic "Student" fallback (D-15).
  const senderName =
    (room.buyerId === userId
      ? room.buyer.displayName
      : room.seller.displayName) ?? "Student";
  if (created.counteredAuthorId !== null) {
    await notifyOfflineSafe(roomId, created.counteredAuthorId, {
      kind: "chat-offer-resolved",
      outcome: "countered",
      senderName,
      amount: created.offer.amount,
      listingTitle: room.listing.title,
      roomId,
    });
  } else {
    const recipientId = room.buyerId === userId ? room.sellerId : room.buyerId;
    await notifyOfflineSafe(roomId, recipientId, {
      kind: "chat-offer",
      senderName,
      amount: created.offer.amount,
      listingTitle: room.listing.title,
      roomId,
    });
  }
  return payload;
}

/**
 * CHAT-03 acceptOffer (D-01/D-02/D-03): the offer's RECIPIENT resolves the offer and
 * reserves the listing in ONE interactive transaction — (1) advisory in-tx reads (room
 * ids + the offer row; the participant assert 404s out of the tx, the correctness
 * gates stay in the WHEREs), (2) offer→ACCEPTED keyed { id, roomId, status PENDING,
 * authorId not-accepter } — count 0 covers double-accept, self-accept, and
 * already-resolved as the same 409, (3) listing AVAILABLE→RESERVED keyed { id,
 * sellerId, status AVAILABLE, deletedAt null } + statusChangedAt stamp — count 0
 * re-reads the CURRENT status into the 409 and the WHOLE transaction rolls back (the
 * offer stays PENDING), (4) every OTHER pending offer on the listing → DECLINED (D-02),
 * (5) a sender-less SYSTEM_NOTE_RESERVED message into every OTHER open room on the
 * listing + each room's lastActivityAt stamp (D-03 + Pitfall 10). Zero network calls
 * inside (Pitfall 5); AFTER commit the accepting room gets chat:refresh and each
 * touched room gets its message:new note payload plus chat:refresh. Returns the
 * route-level ack shape { ok: true }.
 */
export async function acceptOffer(
  userId: string,
  roomId: string,
  offerId: string,
): Promise<{ ok: true }> {
  await requireRoomMember(userId, roomId);

  const resolved: {
    notes: { id: string; roomId: string; createdAt: Date }[];
    autoDeclined: { roomId: string; authorId: string; amount: number }[];
    offerAuthorId: string;
    offerAmount: number;
    listingTitle: string;
  } = await prisma.$transaction(async (tx) => {
    // (1) Advisory in-tx reads — labels and error copy only (the listing title and the
    // offer amount feed the D-16 resolution emails after commit).
    const room = await tx.chatRoom.findUnique({
      where: { id: roomId },
      select: {
        buyerId: true,
        sellerId: true,
        listingId: true,
        listing: { select: { title: true } },
      },
    });
    if (!room || (room.buyerId !== userId && room.sellerId !== userId)) {
      throw new AppError(404, "NOT_FOUND", NOT_FOUND_MESSAGE);
    }
    const offer = await tx.offer.findUnique({
      where: { id: offerId },
      select: {
        id: true,
        roomId: true,
        status: true,
        authorId: true,
        listingId: true,
        amount: true,
      },
    });
    if (!offer || offer.roomId !== roomId) {
      throw new AppError(409, "CONFLICT", RACE_CONFLICT_MESSAGE);
    }
    // (2) The offer resolution — the WHERE IS the gate (T-05-04): recipient-only
    // (authorId not-accepter) + still-live (status PENDING). Covers double-accept,
    // self-accept, and already-resolved as one 0-row conflict.
    const accepted = await tx.offer.updateMany({
      where: {
        id: offerId,
        roomId,
        status: "PENDING",
        authorId: { not: userId },
      },
      data: { status: "ACCEPTED" },
    });
    if (accepted.count === 0) {
      throw new AppError(409, "CONFLICT", RACE_CONFLICT_MESSAGE);
    }
    // (3) The D-01 edge — acceptance commits the seller to the deal (RESERVED,
    // statusChangedAt stamped); the WHERE carries sellerId + AVAILABLE + not-tombstoned
    // so a racing transition/sweep loses as 0 rows → re-read → 409 naming the CURRENT
    // status, and the whole transaction (including step 2) rolls back.
    const moved = await tx.listing.updateMany({
      where: {
        id: offer.listingId,
        sellerId: room.sellerId,
        status: "AVAILABLE",
        deletedAt: null,
      },
      data: { status: "RESERVED", statusChangedAt: new Date() },
    });
    if (moved.count === 0) {
      const now_ = await tx.listing.findUnique({
        where: { id: offer.listingId },
        select: { status: true },
      });
      throw new AppError(
        409,
        "CONFLICT",
        conflictMessage(now_?.status ?? "unavailable"),
      );
    }
    // (4) D-02: every OTHER pending offer on the listing closes in the same breath.
    // The competing authors are read BEFORE the decline so each one's OWN room can
    // ride its own first-then-quiet state after commit (advisory read — the
    // updateMany WHERE below stays the correctness gate; an offer created inside the
    // race window is declined but not emailed).
    const autoDeclined = await tx.offer.findMany({
      where: {
        listingId: offer.listingId,
        status: "PENDING",
        id: { not: offerId },
      },
      select: { roomId: true, authorId: true, amount: true },
    });
    await tx.offer.updateMany({
      where: {
        listingId: offer.listingId,
        status: "PENDING",
        id: { not: offerId },
      },
      data: { status: "DECLINED" },
    });
    // (5) D-03: a sender-less system note in every OTHER open room on the listing.
    // Per-room create (not createMany) so each committed row's id rides its
    // post-commit message:new payload.
    const otherRooms = await tx.chatRoom.findMany({
      where: { listingId: offer.listingId, id: { not: roomId } },
      select: { id: true },
    });
    const notes: { id: string; roomId: string; createdAt: Date }[] = [];
    for (const other of otherRooms) {
      const note = await tx.message.create({
        data: {
          roomId: other.id,
          senderId: null,
          kind: "SYSTEM",
          body: SYSTEM_NOTE_RESERVED,
        },
      });
      await tx.chatRoom.update({
        where: { id: other.id },
        data: { lastActivityAt: new Date() },
      });
      notes.push({
        id: note.id,
        roomId: note.roomId,
        createdAt: note.createdAt,
      });
    }
    return {
      notes,
      autoDeclined,
      offerAuthorId: offer.authorId,
      offerAmount: offer.amount,
      listingTitle: room.listing.title,
    };
  });

  // AFTER commit (Pitfall 5): the accepting room re-syncs; each touched room gets the
  // committed note (validated through the shared union) plus a refresh invalidation.
  emitToRoom(`chat:${roomId}`, "chat:refresh", {
    roomId,
    reason: "offer-resolved",
  });
  for (const note of resolved.notes) {
    const notePayload = systemMessageSchema.parse({
      id: note.id,
      roomId: note.roomId,
      createdAt: note.createdAt.toISOString(),
      kind: "SYSTEM",
      senderId: null,
      body: SYSTEM_NOTE_RESERVED,
      offer: null,
    });
    emitToRoom(`chat:${note.roomId}`, "message:new", notePayload);
    emitToRoom(`chat:${note.roomId}`, "chat:refresh", {
      roomId: note.roomId,
      reason: "offer-resolved",
    });
  }
  // D-16 (05-05): resolution emails ride the SAME first-then-quiet plumbing as chat
  // messages — accepted to the offer's author, declined to every auto-declined buyer
  // (D-02) through their OWN room's state. Identities resolve server-side with the
  // generic "Student" fallback (D-15); the accepter is never emailed about their own
  // action (their auto-declined counter learns nothing new from themselves).
  const accepter = await prisma.user.findUnique({
    where: { id: userId },
    select: { displayName: true },
  });
  const accepterName = accepter?.displayName ?? "Student";
  await notifyOfflineSafe(roomId, resolved.offerAuthorId, {
    kind: "chat-offer-resolved",
    outcome: "accepted",
    senderName: accepterName,
    amount: resolved.offerAmount,
    listingTitle: resolved.listingTitle,
    roomId,
  });
  for (const declined of resolved.autoDeclined) {
    if (declined.authorId === userId) continue;
    await notifyOfflineSafe(declined.roomId, declined.authorId, {
      kind: "chat-offer-resolved",
      outcome: "declined",
      senderName: accepterName,
      amount: declined.amount,
      listingTitle: resolved.listingTitle,
      roomId: declined.roomId,
    });
  }
  return { ok: true };
}

/**
 * CHAT-03 declineOffer: the offer's RECIPIENT declines flat (D-06) — the WHERE carries
 * status PENDING + authorId not-decliner, so the author's own decline attempt and an
 * already-resolved offer are the same 0-row 409 CONFLICT (no state distinguisher beyond
 * the WHERE — decline is a conflict, never a 403). Decline is recoverable: the author
 * may simply re-offer (a new live offer supersedes nothing here — the declined one is
 * already terminal). AFTER commit the room gets chat:refresh "offer-resolved".
 */
export async function declineOffer(
  userId: string,
  roomId: string,
  offerId: string,
): Promise<{ ok: true }> {
  const room = await requireRoomMember(userId, roomId);
  // The author/amount read is advisory (the offer row is immutable outside status) —
  // the updateMany below stays the gate; a missing offer 409s exactly as count 0 did.
  const offer = await prisma.offer.findUnique({
    where: { id: offerId },
    select: { authorId: true, amount: true },
  });
  if (!offer) {
    throw new AppError(409, "CONFLICT", RACE_CONFLICT_MESSAGE);
  }
  const declined = await prisma.offer.updateMany({
    where: {
      id: offerId,
      roomId,
      status: "PENDING",
      authorId: { not: userId },
    },
    data: { status: "DECLINED" },
  });
  if (declined.count === 0) {
    throw new AppError(409, "CONFLICT", RACE_CONFLICT_MESSAGE);
  }
  emitToRoom(`chat:${roomId}`, "chat:refresh", {
    roomId,
    reason: "offer-resolved",
  });
  // D-16 (05-05): the author learns the offer died — through the room's first-then-
  // quiet state, server-resolved identity (D-15), strictly after the gate + emit.
  const decliner = await prisma.user.findUnique({
    where: { id: userId },
    select: { displayName: true },
  });
  await notifyOfflineSafe(roomId, offer.authorId, {
    kind: "chat-offer-resolved",
    outcome: "declined",
    senderName: decliner?.displayName ?? "Student",
    amount: offer.amount,
    listingTitle: room.listing.title,
    roomId,
  });
  return { ok: true };
}
