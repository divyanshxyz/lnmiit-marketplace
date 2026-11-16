import { Prisma } from "../generated/prisma/client";
import { prisma } from "../lib/prisma";

// Chat data access (CHAT-01/02, 05-01): thin Prisma wrappers in the favorite.repo.ts
// house style — no business logic, no AppErrors (the service owns gates and parity).
// The create-or-return backstop is the schema's @@unique([listingId, buyerId]):
// createRoom's P2002 is the serialization point a concurrent double-create collapses
// on (the service re-reads and returns the winner). Every read is membership-keyed by
// the CALLER (the service resolves role/counterpart from the row) — rows of other
// pairs are unreachable. Tombstone discipline (Shared Pattern 7): hub reads filter
// `listing.deletedAt IS NULL` server-side — a room whose listing is tombstoned is
// unreachable everywhere (the service 404s it on direct reads with the same parity
// message). lastActivityAt is stamped by the service on EVERY event (message/offer/
// system note — Pitfall 10); this file only writes what it is told. The D-13
// suppression is claimNotification's conditional CAS (05-11, WR-03): the first-then-
// quiet compare-and-swap whose win GATES the offline teaser enqueue — the claim
// replaced the old read-then-write pair outright.

/** D-10 hub cap (planner resolution, RESEARCH Open Question 1): full fetch, capped at 200 rooms. */
const HUB_ROOM_CAP = 200;

/** The room's listing block as the hub/detail reads project it (cover = min-sortOrder image). */
const listingSummarySelect = {
  slug: true,
  title: true,
  price: true,
  status: true,
  deletedAt: true,
  images: {
    orderBy: { sortOrder: "asc" as const },
    take: 1,
    select: { publicId: true },
  },
} as const;

/** Participant projection — id + display name only (no email leak, D-10/D-12). */
const participantSelect = { id: true, displayName: true } as const;

/** CHAT-01 create — plain create; the @@unique([listingId, buyerId]) pair is the gate. */
export function createRoom(
  data: { listingId: string; buyerId: string; sellerId: string },
  tx?: Prisma.TransactionClient,
) {
  const db = tx ?? prisma;
  return db.chatRoom.create({ data });
}

/** The create-or-return lookup: the caller's ONE room for this listing (select id only). */
export function findRoomByListingAndBuyer(listingId: string, buyerId: string) {
  return prisma.chatRoom.findUnique({
    where: { listingId_buyerId: { listingId, buyerId } },
    select: { id: true },
  });
}

/**
 * The ONE read that serves getRoomDetail (and every membership gate): room + listing
 * summary (including deletedAt — the service's tombstone-parity input) + both
 * participants. The service derives the caller's role and counterpart from buyerId/
 * sellerId — one query, no second round-trip.
 */
export function findRoomById(roomId: string) {
  return prisma.chatRoom.findUnique({
    where: { id: roomId },
    select: {
      id: true,
      buyerId: true,
      sellerId: true,
      // The room's own listingId — the denormalized Offer.listingId input for 05-02's
      // makeOffer (the Offer row is keyed to the listing, not just the room).
      listingId: true,
      listing: { select: listingSummarySelect },
      buyer: { select: participantSelect },
      seller: { select: participantSelect },
    },
  });
}

/** Membership probe (05-03's socket join mirrors it) — boolean via one indexed count. */
export async function isParticipant(
  userId: string,
  roomId: string,
): Promise<boolean> {
  const count = await prisma.chatRoom.count({
    where: { id: roomId, OR: [{ buyerId: userId }, { sellerId: userId }] },
  });
  return count > 0;
}

/** Both-role room ids for a user (05-02's acceptance fan-out seeds its room scans). */
export function listRoomIdsForUser(userId: string) {
  return prisma.chatRoom.findMany({
    where: { OR: [{ buyerId: userId }, { sellerId: userId }] },
    select: { id: true },
  });
}

/**
 * The D-10 hub read: the user's rooms in BOTH roles, most-recent-activity-first
 * (lastActivityAt DESC — stamped on every event), capped at 200, each with the
 * listing summary + counterpart + the room's LATEST event. The latest event is one
 * raw-SQL DISTINCT ON ("roomId") over Message ordered (createdAt DESC, id DESC) — the
 * Phase 3 raw-SQL repo precedent; system notes and offer messages count as events
 * (Pitfall 10: the preview must agree with the room's tail). Tombstoned-listing rooms
 * drop out server-side (the tombstone discipline — they 404 on direct reads anyway).
 */
export async function listHubRooms(userId: string) {
  const rows = await prisma.chatRoom.findMany({
    where: {
      OR: [{ buyerId: userId }, { sellerId: userId }],
      listing: { deletedAt: null },
    },
    orderBy: { lastActivityAt: "desc" },
    take: HUB_ROOM_CAP,
    select: {
      id: true,
      buyerId: true,
      sellerId: true,
      lastActivityAt: true,
      listing: { select: listingSummarySelect },
      buyer: { select: participantSelect },
      seller: { select: participantSelect },
    },
  });

  interface LastEventRow {
    roomId: string;
    kind: string;
    body: string | null;
    createdAt: Date;
    offerAmount: number | null;
    offerStatus: string | null;
  }
  const roomIds = rows.map((row) => row.id);
  const lastEvents: LastEventRow[] =
    roomIds.length === 0
      ? []
      : await prisma.$queryRaw<LastEventRow[]>`
        SELECT DISTINCT ON ("m"."roomId")
          "m"."roomId",
          "m"."kind",
          "m"."body",
          "m"."createdAt",
          "o"."amount" AS "offerAmount",
          "o"."status" AS "offerStatus"
        FROM "Message" "m"
        LEFT JOIN "Offer" "o" ON "o"."id" = "m"."offerId"
        WHERE "m"."roomId" IN (${Prisma.join(roomIds)})
        ORDER BY "m"."roomId", "m"."createdAt" DESC, "m"."id" DESC
      `;
  const eventByRoom = new Map(lastEvents.map((event) => [event.roomId, event]));

  // The 18-01 wire extension (UI-10/D-12): the viewer-role-keyed DISPLAY-ONLY
  // unread count — room messages whose senderId differs from the viewer (IS
  // DISTINCT FROM, so sender-less SYSTEM notes count as unseen events) and whose
  // createdAt is strictly after the VIEWER's own role-keyed lastSeen column. The
  // column choice mirrors stampSeen's discipline exactly (buyerId = viewer →
  // buyerLastSeenAt, else sellerLastSeenAt — the row set is already filtered to
  // the caller's rooms, so the CASE can never surface another member's unseen
  // state, T-18-02). ONE grouped raw query over the roomIds (the lastEvents
  // pattern above; single roundtrip) with the count projected EXACTLY ONCE per
  // room row — never pasted into a second SELECT branch with a duplicate output
  // alias (the P10 WR-01 lesson). A NULL lastSeen (never stamped) coalesces to
  // -infinity: everything before the viewer's first visit is unread.
  interface UnreadRow {
    roomId: string;
    unreadCount: number;
  }
  const unreadRows: UnreadRow[] =
    roomIds.length === 0
      ? []
      : await prisma.$queryRaw<UnreadRow[]>`
        SELECT "m"."roomId", COUNT(*)::int AS "unreadCount"
        FROM "Message" "m"
        JOIN "ChatRoom" "r" ON "r"."id" = "m"."roomId"
        WHERE "m"."roomId" IN (${Prisma.join(roomIds)})
          AND "m"."senderId" IS DISTINCT FROM ${userId}
          AND "m"."createdAt" > COALESCE(
            CASE WHEN "r"."buyerId" = ${userId}
              THEN "r"."buyerLastSeenAt"
              ELSE "r"."sellerLastSeenAt"
            END,
            '-infinity'::timestamptz
          )
        GROUP BY "m"."roomId"
      `;
  const unreadByRoom = new Map(
    unreadRows.map((unread) => [unread.roomId, unread.unreadCount]),
  );

  return rows.map((row) => ({
    id: row.id,
    buyerId: row.buyerId,
    sellerId: row.sellerId,
    lastActivityAt: row.lastActivityAt,
    listing: row.listing,
    buyer: row.buyer,
    seller: row.seller,
    lastEvent: eventByRoom.get(row.id) ?? null,
    unreadCount: unreadByRoom.get(row.id) ?? 0,
  }));
}

/**
 * The CHAT-02 history page: keyset on (createdAt, id) DESC — row-value order cannot
 * merge, skip, or duplicate rows at the boundary (the 03-01 idiom). LIMIT fetches
 * pageSize + 1 LOOKAHEAD rows: nextCursor is encoded from the LAST SHOWN row only
 * when the lookahead exists, so the client can never fetch an empty next page. The
 * cursor arrives already DECODED by chatCursorSchema (validate() stashed it on
 * req.validated) — this file only ENCODES the opaque next token.
 */
export async function listMessagePage(
  roomId: string,
  cursor: { c: string; id: string } | null,
  pageSize: number,
) {
  const rows = await prisma.message.findMany({
    where: {
      roomId,
      ...(cursor
        ? {
            OR: [
              { createdAt: { lt: new Date(cursor.c) } },
              { createdAt: new Date(cursor.c), id: { lt: cursor.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: pageSize + 1,
  });
  const hasLookahead = rows.length > pageSize;
  const shown = hasLookahead ? rows.slice(0, pageSize) : rows;
  // Offer cards ride OFFER-kind messages via the plain offerId column (no relation) —
  // one batched read joins them; the service maps each row's card payload.
  const offerIds = shown
    .filter((row) => row.offerId !== null)
    .map((row) => row.offerId as string);
  const offers =
    offerIds.length === 0
      ? []
      : await prisma.offer.findMany({ where: { id: { in: offerIds } } });
  const offerById = new Map(offers.map((offer) => [offer.id, offer]));

  let nextCursor: string | null = null;
  if (hasLookahead) {
    const boundary = shown[shown.length - 1];
    nextCursor = Buffer.from(
      JSON.stringify({
        c: boundary.createdAt.toISOString(),
        id: boundary.id,
      }),
    ).toString("base64url");
  }
  return { rows: shown, offerById, nextCursor };
}

/** Persist one message. PrismaPromise-returning so the $transaction array form composes it. */
export function createMessage(
  data: {
    roomId: string;
    senderId?: string | null;
    kind: string;
    body?: string | null;
    offerId?: string | null;
  },
  tx?: Prisma.TransactionClient,
) {
  const db = tx ?? prisma;
  return db.message.create({ data });
}

/**
 * Stamp the room's hub-ordering clock (D-10/Pitfall 10) — called on EVERY event by the
 * service, inside the same transaction as the write. PrismaPromise-returning for the
 * array form; 05-02's acceptance transaction passes its interactive `tx`.
 */
export function stampLastActivity(
  roomId: string,
  tx?: Prisma.TransactionClient,
) {
  const db = tx ?? prisma;
  return db.chatRoom.update({
    where: { id: roomId },
    data: { lastActivityAt: new Date() },
  });
}

/**
 * D-13 re-arm (CHAT-05 groundwork): stamp the CALLER's lastSeenAt column — the
 * buyer/seller column choice rides the room's own ids, so a forged roomId can never
 * write another participant's suppression state. The notifiedAt columns are
 * claimNotification's CAS concern (05-11): a visit strictly after the last stamp is
 * exactly what re-arms the compare-and-swap.
 */
export async function stampSeen(roomId: string, userId: string) {
  const room = await prisma.chatRoom.findUnique({
    where: { id: roomId },
    select: { buyerId: true, sellerId: true },
  });
  if (!room) return null;
  return prisma.chatRoom.update({
    where: { id: roomId },
    data:
      room.buyerId === userId
        ? { buyerLastSeenAt: new Date() }
        : { sellerLastSeenAt: new Date() },
  });
}

/**
 * D-13 suppression CAS (05-11, WR-03): ONE parameterized conditional UPDATE that claims
 * the role's notification right — the WHERE encodes exactly the old first-then-quiet
 * rule, so the claim WINS (affected count 1) iff the role's notifiedAt IS NULL (never
 * emailed), OR their lastSeenAt IS NOT NULL AND strictly greater than their notifiedAt
 * (markSeen re-armed). A count of 0 means the suppression holds: already emailed since
 * their last visit, or a concurrent caller just won the row (the winner emails, the
 * loser returns silently — exactly one teaser per away-visit under concurrency; D-13's
 * Gmail budget is enforced atomically, not by incidental ordering). Prisma's updateMany
 * WHERE cannot compare two columns, so this is a tagged-template $executeRaw with bind
 * parameters for roomId/when and Prisma.raw ONLY for the two role-derived column
 * identifiers (role is the literal union "buyer" | "seller" — never user input; the
 * identifier switch mirrors stampSeen's column choice). Returns the affected-row count.
 */
export async function claimNotification(
  roomId: string,
  role: "buyer" | "seller",
  when: Date,
): Promise<number> {
  const notifiedCol = role === "buyer" ? "buyerNotifiedAt" : "sellerNotifiedAt";
  const seenCol = role === "buyer" ? "buyerLastSeenAt" : "sellerLastSeenAt";
  return prisma.$executeRaw`
    UPDATE "ChatRoom"
    SET ${Prisma.raw(`"${notifiedCol}"`)} = ${when}
    WHERE "id" = ${roomId}
      AND (
        ${Prisma.raw(`"${notifiedCol}"`)} IS NULL
        OR (
          ${Prisma.raw(`"${seenCol}"`)} IS NOT NULL
          AND ${Prisma.raw(`"${seenCol}"`)} > ${Prisma.raw(`"${notifiedCol}"`)}
        )
      )
  `;
}

/**
 * The A5 lookup (GET /api/listings/:slug's viewerRoomId): the viewer's EXISTING room
 * for this listing when they are the BUYER, else null — the 05-04 Chat CTA's S3
 * visibility rule consumes it (server-derived; never a second client probe).
 */
export function findViewerRoomForListing(listingId: string, viewerId: string) {
  return prisma.chatRoom.findFirst({
    where: { listingId, buyerId: viewerId },
    select: { id: true },
  });
}
