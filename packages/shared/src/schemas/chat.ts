import { z } from "zod";
import { listingStatusEnum } from "./listing";

// Chat + offer contract (CHAT-01/02, Phase 5; 05-01) — the wire shapes for the
// bargaining data plane: the message discriminated union (REST responses, keyset
// history pages, and — from 05-03 — the socket message:new fan-out; ONE shape for all
// three doors), the offer card, the D-10 hub row, the room detail, and the typed
// socket event maps the socket layer and client singleton share.
// OWNERSHIP RULE (listing.ts precedent): this shared package is the SOLE owner of the
// message-kind value set (TEXT|OFFER|SYSTEM), the offer-state value set
// (PENDING|ACCEPTED|DECLINED|COUNTERED|SUPERSEDED), their display labels, and the
// offer amount bounds — the Prisma schema deliberately duplicates the enum VALUES for
// storage (profile.ts precedent). Offer amounts are INTEGER PAISE end-to-end.

/** How a message renders — TEXT (user chat), OFFER (the structured card), SYSTEM (D-03 sender-less note). */
export const messageKindEnum = z.enum(["TEXT", "OFFER", "SYSTEM"]);

/**
 * The D-06 offer-state set (research-standard, no expiry timers): PENDING is the one
 * live state (D-07 — at most one per room, DB-enforced by the partial unique index);
 * ACCEPTED/DECLINED are terminal resolutions; COUNTERED/SUPERSEDED mark offers replaced
 * by a newer number (D-05/D-06 counter loop).
 */
export const offerStatusEnum = z.enum([
  "PENDING",
  "ACCEPTED",
  "DECLINED",
  "COUNTERED",
  "SUPERSEDED",
]);

/** Display labels for offer state chips — keyed by offerStatusEnum values. */
export const OFFER_STATE_LABELS: Record<
  z.infer<typeof offerStatusEnum>,
  string
> = {
  PENDING: "Pending",
  ACCEPTED: "Accepted",
  DECLINED: "Declined",
  COUNTERED: "Countered",
  SUPERSEDED: "Superseded",
};

/**
 * The D-03 system-note literal posted into every OTHER open room when an offer is
 * accepted (05-02's acceptance transaction) — single-sourced here so the emitter, the
 * worker templates, and the room UI can never drift.
 */
export const SYSTEM_NOTE_RESERVED = "This item is now reserved";

/**
 * The D-13 moderation system-note literal inserted into EVERY chat room of a listing
 * when admins take it down (06-02's takedown transaction) — single-sourced here with
 * the exact same role as SYSTEM_NOTE_RESERVED: the transaction, the worker templates,
 * and the room UI can never drift, and the fixed string is what the 06-05 room/hub
 * renderings assert against (E8: rendered by the EXISTING system-note treatment, zero
 * new UI mechanism).
 */
export const SYSTEM_NOTE_TAKEN_DOWN = "This listing was removed by moderators";

/**
 * Offer amount bounds (integer paise): min 100 = ₹1 per UI-SPEC (offers below a rupee
 * are noise); max 2,147,483,600 reuses the feed's int4 paise ceiling — ×1 paise must
 * stay < 2^31 so the Offer.amount Int column can never overflow (Research Open
 * Question 4 resolution; the feed filter's WR-02 bound shape).
 */
export const offerAmountSchema = z.number().int().min(100).max(2_147_483_600);

/** The offer card payload — rides inside OFFER-kind messages (and the REST offer surface from 05-02). */
export const offerSchema = z.object({
  id: z.string(),
  roomId: z.string(),
  authorId: z.string(), // buyer OR seller — counters are author-sent (D-05)
  amount: offerAmountSchema,
  status: offerStatusEnum,
  createdAt: z.string(), // ISO timestamp
});

/** Composer cap (UI-SPEC): 1..2000 chars — bounds payload size under the spam window. */
export const messageBodySchema = z.string().min(1).max(2000);

// The message wire shape as a discriminated union on `kind` — every member carries
// id + roomId + createdAt (the keyset key). Exactly one of {body, offer} is non-null
// per kind, and SYSTEM notes are sender-less (D-03) — the union makes the illegal
// combinations (TEXT with an offer, OFFER without one, SYSTEM with a sender)
// unrepresentable on the wire.
const messageBaseSchema = z.object({
  id: z.string(),
  roomId: z.string(),
  createdAt: z.string(), // ISO timestamp — the history keyset key
});

export const textMessageSchema = messageBaseSchema.extend({
  kind: z.literal("TEXT"),
  senderId: z.string(),
  body: messageBodySchema,
  offer: z.null(),
});

export const offerMessageSchema = messageBaseSchema.extend({
  kind: z.literal("OFFER"),
  senderId: z.string(),
  body: z.null(), // the card IS the content — no free text rides an offer message
  offer: offerSchema,
});

export const systemMessageSchema = messageBaseSchema.extend({
  kind: z.literal("SYSTEM"),
  senderId: z.null(), // D-03: sender-less, rendered distinctly from user messages
  body: z.string(), // e.g. SYSTEM_NOTE_RESERVED
  offer: z.null(),
});

export const messageSchema = z.discriminatedUnion("kind", [
  textMessageSchema,
  offerMessageSchema,
  systemMessageSchema,
]);

/**
 * The message-history cursor (CHAT-02): base64url JSON over the boundary row, single
 * arm { c: createdAt ISO, id } — the cursorSchema idiom (listing.ts) narrowed to the
 * history keyset. A token that does not decode (garbage, wrong shape) FAILS validation
 * — it is never silently treated as "page 1" (the garbage cursor 422s at the edge).
 * The transform yields the decoded payload so the repository consumes it without a
 * second decode implementation.
 */
export const chatCursorSchema = z
  .string()
  .max(512)
  .transform((raw, ctx) => {
    try {
      // base64url → base64 (charset swap + re-pad) — atob is browser- and Node-safe.
      const base64 = raw.replace(/-/g, "+").replace(/_/g, "/");
      const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
      const json: unknown = JSON.parse(atob(padded));
      const payload = z
        .object({
          c: z
            .string()
            .min(1)
            .refine((v) => !Number.isNaN(Date.parse(v)), {
              message: "Cursor boundary is not a valid timestamp",
            }), // boundary row createdAt (ISO)
          id: z.string().min(1), // boundary row id — the unique tiebreak
        })
        .parse(json);
      return payload;
    } catch {
      ctx.addIssue({ code: "custom", message: "Malformed cursor" });
      return z.NEVER;
    }
  });

/** The compact listing block every chat surface carries (hub row + room header strip). */
export const chatListingSummarySchema = z.object({
  slug: z.string(),
  title: z.string(),
  price: z.number().int(), // integer paise
  status: listingStatusEnum, // the CURRENT status — D-10's status badge input
  coverPublicId: z.string().nullable(), // null = no images attached
});

/** The other party in a 1-on-1 room — id + display name only (no email leak). */
export const chatParticipantSchema = z.object({
  id: z.string(),
  displayName: z.string().nullable(),
});

/**
 * The hub row's "last event" preview (D-10, Pitfall 10): the room's latest Message of
 * ANY kind — system notes and offer messages count as events. kind "NONE" = the room
 * has no events yet (empty body/offer/createdAt).
 */
export const lastEventSchema = z.object({
  kind: z.enum(["TEXT", "OFFER", "SYSTEM", "NONE"]),
  body: z.string().nullable(),
  offer: z
    .object({ amount: z.number().int(), status: offerStatusEnum })
    .nullable(),
  createdAt: z.string().nullable(),
});

/** One D-10 hub row: the listing summary, the counterpart, and the last event. */
export const chatRoomSummarySchema = z.object({
  id: z.string(),
  listing: chatListingSummarySchema,
  counterpart: chatParticipantSchema,
  lastActivityAt: z.string(), // ISO timestamp — the hub's most-recent-activity ordering key
  lastEvent: lastEventSchema,
  // The 18-01 wire extension (UI-10/D-12 — the verbatim P10 imageCount precedent
  // at listing.ts): a DISPLAY-ONLY count of the viewer's unseen counterpart
  // events, projected once per room row by GET /api/chats. Optional = stale
  // payloads parse with zero churn (the client renders the hub chip only when
  // the field is present and > 0); min(0) — a count is never negative or
  // fractional. No socket event, no invalidation wiring carries it (Phase 19
  // owns freshness).
  unreadCount: z.number().int().min(0).optional(),
});

/** GET /api/chats wire response — full fetch (campus scale), no cursor. */
export const chatRoomsResponseSchema = z.object({
  rooms: z.array(chatRoomSummarySchema),
});

/** GET /api/chats/:roomId detail — the room header strip's payload (D-12). */
export const chatRoomDetailSchema = z.object({
  id: z.string(),
  myRole: z.enum(["buyer", "seller"]), // drives which offer actions the room renders (D-05)
  listing: chatListingSummarySchema,
  counterpart: chatParticipantSchema,
});

/** GET /api/chats/:roomId/messages wire response — one keyset page. */
export const messagesPageSchema = z.object({
  messages: z.array(messageSchema),
  nextCursor: z.string().nullable(), // null = the caller is on the last (oldest) page
});

/** POST /api/chats create-or-return response — the room id to navigate to (CHAT-01/D-09). */
export const roomCreatedResponseSchema = z.object({
  id: z.string(),
});

/** POST /api/chats body — the listing to open (or return) a room on. */
export const createRoomInputSchema = z.object({
  listingId: z.string().min(1),
});

/** POST /api/chats/:roomId/messages body — the composer payload (the ONLY user-writable message field). */
export const postMessageInputSchema = z.object({
  body: messageBodySchema,
});

// --- Typed socket event contracts (05-03 wires the server; 05-06 the client) ----------
// Source: socket.io/docs/v4/typescript/ — shared package owns the payload SCHEMAS; the
// event maps reference their inferred types so REST responses, history pages, and
// socket fan-out all speak one wire shape.

export const chatRefreshReasonEnum = z.enum([
  "offer-resolved", // an offer reached a terminal state (accepted/declined/countered/superseded)
  "listing-status", // the room's listing status changed (acceptance → RESERVED, unreserve, sweep)
  "offer-new", // a new live offer landed in the room
  "moderation", // A5 (06-02): a moderator touched the listing — tombstone + system notes
]);

export type ChatRefreshReason = z.infer<typeof chatRefreshReasonEnum>;

/** The ONLY client→server business event — every mutation stays REST (anti-pattern guard). */
export interface ClientToServerEvents {
  "chat:join": (payload: { roomId: string }) => void;
}

/** Server→client fan-out. `message:new` carries the message union; `chat:refresh` only invalidates. */
export interface ServerToClientEvents {
  "message:new": (payload: Message) => void;
  "chat:refresh": (payload: {
    roomId: string;
    reason: ChatRefreshReason;
  }) => void;
  "presence:update": (payload: {
    roomId: string;
    userId: string;
    online: boolean;
  }) => void;
}

/** Per-socket identity attached by the handshake middleware (05-03) — mirrors req.user. */
export interface SocketData {
  userId: string;
}

export type MessageKind = z.infer<typeof messageKindEnum>;
export type OfferStatus = z.infer<typeof offerStatusEnum>;
export type Offer = z.infer<typeof offerSchema>;
export type Message = z.infer<typeof messageSchema>;
export type ChatCursor = z.infer<typeof chatCursorSchema>;
export type ChatListingSummary = z.infer<typeof chatListingSummarySchema>;
export type ChatParticipant = z.infer<typeof chatParticipantSchema>;
export type LastEvent = z.infer<typeof lastEventSchema>;
export type ChatRoomSummary = z.infer<typeof chatRoomSummarySchema>;
export type ChatRoomsResponse = z.infer<typeof chatRoomsResponseSchema>;
export type ChatRoomDetail = z.infer<typeof chatRoomDetailSchema>;
export type MessagesPage = z.infer<typeof messagesPageSchema>;
export type RoomCreatedResponse = z.infer<typeof roomCreatedResponseSchema>;
export type CreateRoomInput = z.infer<typeof createRoomInputSchema>;
export type PostMessageInput = z.infer<typeof postMessageInputSchema>;
