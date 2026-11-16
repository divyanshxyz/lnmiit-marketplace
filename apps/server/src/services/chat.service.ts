import { Prisma } from "../generated/prisma/client";
import type {
  ChatCursor,
  ChatRoomDetail,
  ChatRoomsResponse,
  Message,
  MessagesPage,
  OfferStatus,
} from "@lnm/shared";
import { textMessageSchema } from "@lnm/shared";
import { AppError } from "../api/middleware/appError";
import { limitChatMessage } from "../api/middleware/rateLimit";
import { prisma } from "../lib/prisma";
import * as chatRepo from "../repositories/chat.repo";
import { emitToRoom } from "../sockets/emitter";
import * as presence from "../sockets/presence";
import type { ChatNotifyJob } from "../workers/mail.types";
import { mailQueue } from "../workers/queues";
import { conflictMessage } from "./listing.service";

// Chat service (CHAT-01/02, 05-01): the room/message orchestration over chat.repo.
// IDENTITY: every call is keyed on the route's req.user.id parameter — never the
// request body (T-02-14). 404 PARITY (T-05-01): a room that is missing, whose listing
// is tombstoned, or whose participants exclude the caller answers the SAME
// AppError 404 NOT_FOUND — no existence leak across all three cases (T-05-01's IDOR
// mitigation; the route suite asserts the parity trio).
//
// D-04 (the listing-status gate): only NEW rooms are gated on AVAILABLE — the gate is
// server-enforced here (the client merely hides the CTA in 05-04); messages keep
// flowing in EXISTING rooms at every status (RESERVED/SOLD/ARCHIVED — pickup
// coordination and post-sale questions are legitimate traffic; Phase 6 tombstoning
// expects the rooms-stay-intact rule). The gate's read is ADVISORY (the advisory-read
// rule): it shapes the 404/409 UX, while the durable backstops live in the
// WHERE/create keys — the @@unique([listingId, buyerId]) pair serializes create-or-
// return (P2002 → re-read), and a room that opens inside a race window with a
// just-reserved listing is an EXISTING room the moment it exists (harmless by D-04).
// CR-01 (05-08 gap closure): the existing-room lookup precedes this gate — existing
// rooms are returnable at every listing status, so the gate only shapes NEW-room
// creation.
//
// REST-FIRST PERSISTENCE (roadmap criterion 1): postMessage persists + stamps the
// room's lastActivityAt in ONE $transaction (two statements, zero external calls
// inside — the 5s interactive-tx cliff), and only AFTER commit fans out through the
// emitter seam. Sockets never persist — a socket drop loses nothing (history re-syncs
// over REST; the sender's UI firms from the REST response body, which IS server truth).

const NOT_FOUND_MESSAGE = "Chat room not found.";
const LISTING_NOT_FOUND_MESSAGE = "Listing not found.";
/** History page size (planner resolution, RESEARCH Open Question 1): exactly 30 per page. */
const CHAT_HISTORY_PAGE_SIZE = 30;

/**
 * CHAT-01/D-10: create-or-return the buyer's ONE room per (listing, buyer). Seller
 * callers answer 409 CONFLICT (no self-chat); a non-AVAILABLE listing answers 409
 * CONFLICT whose message names the CURRENT status (D-04 — the same message shape as
 * every other status gate). CR-01 (05-08): the existing-room lookup runs BEFORE the
 * D-04 status gate — an existing room returns its id at every listing status; only a
 * roomless buyer on a non-AVAILABLE listing hits the 409. A concurrent double-create
 * collapses on the @@unique backstop: P2002 → re-read by (listingId, buyerId) → the
 * winner's room id.
 */
export async function createOrReturnRoom(
  userId: string,
  listingId: string,
): Promise<{ id: string }> {
  const listing = await prisma.listing.findFirst({
    where: { id: listingId, deletedAt: null },
    select: { id: true, sellerId: true, status: true },
  });
  if (!listing) {
    throw new AppError(404, "NOT_FOUND", LISTING_NOT_FOUND_MESSAGE);
  }
  if (listing.sellerId === userId) {
    throw new AppError(409, "CONFLICT", "You can't chat on your own listing.");
  }
  // CR-01 (05-08 gap closure): the EXISTING-room lookup precedes the D-04 status
  // gate — existing rooms are always returnable at every listing status (D-04);
  // the 409 below is reachable only by a buyer WITHOUT a room on the listing.
  const existing = await chatRepo.findRoomByListingAndBuyer(listingId, userId);
  if (existing) {
    return { id: existing.id };
  }
  if (listing.status !== "AVAILABLE") {
    throw new AppError(409, "CONFLICT", conflictMessage(listing.status));
  }
  try {
    const room = await chatRepo.createRoom({
      listingId,
      buyerId: userId,
      sellerId: listing.sellerId,
    });
    return { id: room.id };
  } catch (e) {
    if (!(
      e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002"
    )) {
      throw e;
    }
    // Lost the create race to a concurrent POST — the @@unique backstop collapsed it.
    const winner = await chatRepo.findRoomByListingAndBuyer(listingId, userId);
    if (!winner) {
      throw e;
    }
    return { id: winner.id };
  }
}

/**
 * The shared membership gate behind EVERY room read/write (T-05-01): one findRoomById
 * read, then the three-way parity check — missing row, tombstoned listing, and
 * non-participant all throw the SAME 404 NOT_FOUND (no existence leak).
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

/** GET /:roomId detail (D-12 header strip): role + listing summary + counterpart. */
export async function getRoomDetail(
  userId: string,
  roomId: string,
): Promise<ChatRoomDetail> {
  const room = await requireRoomMember(userId, roomId);
  const isBuyer = room.buyerId === userId;
  const counterpart = isBuyer ? room.seller : room.buyer;
  return {
    id: room.id,
    myRole: isBuyer ? "buyer" : "seller",
    listing: {
      slug: room.listing.slug,
      title: room.listing.title,
      price: room.listing.price,
      status: room.listing.status,
      coverPublicId: room.listing.images[0]?.publicId ?? null,
    },
    counterpart: { id: counterpart.id, displayName: counterpart.displayName },
  };
}

/**
 * CHAT-02's write path (the tracer's core ordering): membership parity → the spam cap
 * BEFORE the write (the service call-site rule) → persist message + stamp
 * lastActivityAt in ONE transaction → AFTER commit, fan out through the emitter seam
 * (a no-op while io is unwired) → return the payload (server truth IS the response
 * body). The REST write hard-codes kind "TEXT" — a client cannot mint SYSTEM or OFFER
 * messages (T-05-03; those are created only by server code from 05-02).
 */
export async function postMessage(
  userId: string,
  roomId: string,
  body: string,
): Promise<Message> {
  const room = await requireRoomMember(userId, roomId);
  await limitChatMessage(userId);
  const [created] = await prisma.$transaction([
    chatRepo.createMessage({ roomId, senderId: userId, kind: "TEXT", body }),
    chatRepo.stampLastActivity(roomId),
  ]);
  const payload = textMessageSchema.parse({
    id: created.id,
    roomId,
    createdAt: created.createdAt.toISOString(),
    kind: "TEXT",
    senderId: userId,
    body,
    offer: null,
  });
  emitToRoom(`chat:${roomId}`, "message:new", payload);
  // CHAT-05 hook (D-13, 05-05): the recipient's first-away email — strictly AFTER the
  // transaction and the emit (the enqueue-never-inside-a-transaction rule). The
  // sender's teaser identity is the display name with the generic "Student" fallback
  // (the 03-06 precedent) — never the raw email prefix (D-15). The notify rides the
  // WR-02 error boundary: the message is committed, so a notify failure degrades to a
  // log line and the wire never reports a failed send (no duplicate retry ring).
  const recipientId = room.buyerId === userId ? room.sellerId : room.buyerId;
  const senderName =
    (room.buyerId === userId
      ? room.buyer.displayName
      : room.seller.displayName) ?? "Student";
  await notifyOfflineSafe(roomId, recipientId, {
    kind: "chat-message",
    senderName,
    listingTitle: room.listing.title,
    roomId,
  });
  return payload;
}

/**
 * WR-02 (05-11): the SHARED error boundary around the post-commit notify path — the
 * teaser email is best-effort, while the message/offer write is already committed and
 * the notify outcome must NEVER influence the REST response (a Redis/mail outage
 * degrades to a log line; the composer's retry ring cannot duplicate a persisted
 * message and an accepted offer never reports "That didn't go through"). Every
 * post-commit call site (postMessage + the five offer sites) rides this wrapper.
 */
export async function notifyOfflineSafe(
  roomId: string,
  recipientId: string,
  job: ChatNotifyJob,
): Promise<void> {
  try {
    await maybeNotifyOffline(roomId, recipientId, job);
  } catch (err) {
    // Best-effort notify failed after a committed write — swallow + log, never rethrow.
    console.error("best-effort offline notify failed", err);
  }
}

/**
 * CHAT-05 (D-13/D-14/D-15, 05-05; CAS hardening 05-11/WR-03): the offline email rule —
 * the FIRST event that lands while the recipient is away emails once, further events in
 * the room stay quiet until their next visit (markSeen re-arms). The order below is
 * load-bearing:
 *   1. resolve the recipient's User row — the envelope address is ALWAYS the DB email
 *      (T-05-14); an absent row aborts silently, never a guessable address;
 *   2. the D-14 offline check — ONE presence-Map lookup, zero Redis commands (the
 *      check stays AHEAD of the CAS: an online recipient is never claimed nor stamped);
 *   3. the per-participant suppression CAS (05-11's chatRepo.claimNotification — the
 *      conditional UPDATE whose WHERE encodes exactly the old quiet rule: notifiedAt
 *      IS NULL OR lastSeenAt > notifiedAt). A count of 0 means the suppression holds —
 *      already emailed since their last visit, or a concurrent caller just won the row
 *      (WR-03: two concurrent away-events yield exactly ONE teaser, the winner emails);
 *   4. enqueue through the EXISTING mail queue ONLY after a won claim — the claim
 *      GATES the send, so D-13's exactly-1-email invariant is atomic at the DB layer,
 *      not a read-then-write window.
 * Accepted trade (the claim precedes the enqueue): an enqueue failure after a won
 * claim holds suppression until the recipient's next visit — a lost teaser, never a
 * duplicate.
 * The helper runs strictly AFTER the emitting service's transaction by construction —
 * every call site is post-commit (the enqueue-never-inside-a-tx rule, WORK-01).
 */
export async function maybeNotifyOffline(
  roomId: string,
  recipientId: string,
  job: ChatNotifyJob,
): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { id: recipientId },
    select: { email: true },
  });
  if (!user) return;
  if (presence.online(recipientId)) return;
  const room = await chatRepo.findRoomById(roomId);
  if (!room || room.listing.deletedAt !== null) return;
  const isBuyer = room.buyerId === recipientId;
  if (!isBuyer && room.sellerId !== recipientId) return;
  const role = isBuyer ? "buyer" : "seller";
  const claimed = await chatRepo.claimNotification(roomId, role, new Date());
  if (claimed === 0) return; // quiet holds, or a concurrent caller just won (WR-03)
  await mailQueue.add("chat", { ...job, to: user.email });
}

/**
 * GET /:roomId/messages (CHAT-02): keyset history, newest first, 30 per page. The
 * cursor arrives already decoded by chatCursorSchema (garbage tokens 422 at the edge —
 * never silently page 1); nextCursor is emitted only from the last shown row when a
 * lookahead row exists.
 */
export async function listMessages(
  userId: string,
  roomId: string,
  cursor: ChatCursor | null,
): Promise<MessagesPage> {
  await requireRoomMember(userId, roomId);
  const { rows, offerById, nextCursor } = await chatRepo.listMessagePage(
    roomId,
    cursor,
    CHAT_HISTORY_PAGE_SIZE,
  );
  const messages = rows.map((row) => toMessage(row, offerById));
  return { messages, nextCursor };
}

/**
 * POST /:roomId/seen — the D-13 re-arm: stamp the CALLER's lastSeenAt (membership
 * 404 parity first). The suppression columns themselves are 05-05's first-then-quiet
 * rule; this endpoint only provides the "recipient visited" signal it consumes.
 */
export async function markSeen(userId: string, roomId: string): Promise<void> {
  await requireRoomMember(userId, roomId);
  await chatRepo.stampSeen(roomId, userId);
}

/**
 * GET / — the D-10 hub inbox: every room the caller holds in EITHER role,
 * most-recent-activity-first (repo-ordered, capped at 200), each row carrying the
 * listing summary, counterpart name, and the last event (Pitfall 10: the latest
 * message of ANY kind — system notes and offer cards count).
 */
export async function listHubRooms(userId: string): Promise<ChatRoomsResponse> {
  const rows = await chatRepo.listHubRooms(userId);
  return {
    rooms: rows.map((row) => {
      const isBuyer = row.buyerId === userId;
      const counterpart = isBuyer ? row.seller : row.buyer;
      const event = row.lastEvent;
      return {
        id: row.id,
        listing: {
          slug: row.listing.slug,
          title: row.listing.title,
          price: row.listing.price,
          status: row.listing.status,
          coverPublicId: row.listing.images[0]?.publicId ?? null,
        },
        counterpart: {
          id: counterpart.id,
          displayName: counterpart.displayName,
        },
        lastActivityAt: row.lastActivityAt.toISOString(),
        lastEvent: event
          ? {
              // kind/offerStatus are stored as strings the server writes ONLY from the
              // shared value sets (@lnm/shared owns them; Prisma duplicates for storage)
              // — the casts assert that invariant.
              kind: event.kind as "TEXT" | "OFFER" | "SYSTEM",
              body: event.body,
              offer:
                event.offerAmount != null && event.offerStatus != null
                  ? {
                      amount: event.offerAmount,
                      status: event.offerStatus as OfferStatus,
                    }
                  : null,
              createdAt: event.createdAt.toISOString(),
            }
          : { kind: "NONE", body: null, offer: null, createdAt: null },
        // The 18-01 wire extension (UI-10/D-12): the repo's viewer-role-keyed
        // display-only projection passes through verbatim — the route's
        // chatRoomsResponseSchema re-parse tolerates the optional field, and the
        // hub chip renders only when it is > 0. No other mapping change.
        unreadCount: row.unreadCount,
      };
    }),
  };
}

/**
 * Map a stored Message row into the shared message union. kind/offerStatus arrive as
 * strings the server writes ONLY from the shared value sets — the narrow casts assert
 * that invariant; a TEXT row with a missing sender degrades to "" rather than lying
 * about the union's shape (server-written rows always carry it).
 */
function toMessage(
  row: {
    id: string;
    roomId: string;
    senderId: string | null;
    kind: string;
    body: string | null;
    offerId: string | null;
    createdAt: Date;
  },
  offerById: Map<
    string,
    {
      id: string;
      roomId: string;
      authorId: string;
      amount: number;
      status: string;
      createdAt: Date;
    }
  >,
): Message {
  const base = {
    id: row.id,
    roomId: row.roomId,
    createdAt: row.createdAt.toISOString(),
  };
  if (row.kind === "OFFER" && row.offerId) {
    const offer = offerById.get(row.offerId);
    if (offer) {
      return {
        ...base,
        kind: "OFFER",
        senderId: row.senderId ?? "",
        body: null,
        offer: {
          id: offer.id,
          roomId: offer.roomId,
          authorId: offer.authorId,
          amount: offer.amount,
          status: offer.status as OfferStatus,
          createdAt: offer.createdAt.toISOString(),
        },
      };
    }
  }
  if (row.kind === "SYSTEM") {
    return {
      ...base,
      kind: "SYSTEM",
      senderId: null,
      body: row.body ?? "",
      offer: null,
    };
  }
  return {
    ...base,
    kind: "TEXT",
    senderId: row.senderId ?? "",
    body: row.body ?? "",
    offer: null,
  };
}
