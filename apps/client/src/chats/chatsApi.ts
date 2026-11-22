import {
  chatRoomDetailSchema,
  chatRoomsResponseSchema,
  messageSchema,
  messagesPageSchema,
  offerMessageSchema,
  roomCreatedResponseSchema,
  type ChatRoomDetail,
  type ChatRoomSummary,
  type Message,
  type MessagesPage,
} from "@lnm/shared";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { apiFetch } from "../lib/apiFetch";
import { parseApiError } from "../lib/apiError";
import { useSession } from "../stores/session";

// Chats query layer (CHAT-01/02 client half, 05-04): the TanStack hooks every
// chat surface consumes, mirroring useFavorites' discipline — shared-schema
// parse inside EVERY queryFn/mutationFn, identity-scoped cache keys (the
// userId segment, 04-review M-02), and enabled-gating on the authenticated
// status. NO optimistic offer/status flips anywhere (server-truth
// invalidation only, 04-04 posture): the wire returns are the fan-out
// payloads, and 05-06's socket layer re-renders through REST invalidation.
// Offer mutations join this file from 05-07.
//
// 404 parity note (T-05-01): a missing room, a foreign room, and a
// tombstoned-listing room all answer the SAME 404 NOT_FOUND — the detail and
// history hooks carry the status on the thrown error (ChatApiError) so the
// room page can select the gone state without parsing messages.

// Copywriting Contract row (binding).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";

/** Failure carrying the HTTP status so consuming pages can branch on it — the
 * DetailFetchError pattern (ListingDetailPage). The room page selects the
 * room-gone state from status 404. */
export class ChatApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ChatApiError";
    this.status = status;
  }
}

async function parseErrorResponse(res: Response): Promise<never> {
  throw new ChatApiError(
    res.status,
    parseApiError(res.status, await res.text())?.message ?? NETWORK_ERROR_COPY,
  );
}

/**
 * The D-10 hub inbox read: GET /api/chats — the caller's rooms in both roles,
 * most-recent-activity-first (server-ordered). Identity-scoped + enabled-gated
 * like the favorites snapshot; the hub renders the array as-is (full fetch,
 * campus scale — no cursor, no load-more).
 */
export function useChatRooms() {
  const status = useSession((s) => s.status);
  const userId = useSession((s) => s.user?.id ?? null);
  return useQuery({
    queryKey: ["chats", "rooms", userId],
    enabled: status === "authenticated",
    queryFn: async (): Promise<ChatRoomSummary[]> => {
      const res = await apiFetch("/api/chats");
      if (!res.ok) {
        throw new Error(
          parseApiError(res.status, await res.text())?.message ??
            NETWORK_ERROR_COPY,
        );
      }
      return chatRoomsResponseSchema.parse(await res.json()).rooms;
    },
    // The keepPreviousData placeholder is deliberately ABSENT here (CR-01, 19
    // fix leg): the key's only variable part is the session identity — a
    // placeholder would serve the previous account's rooms (counterpart names,
    // last-message previews) to the new identity as "success" (query-core
    // retains the observer's last-query reference across the key change; no
    // cache purge can reach it), defeating the M-02 scoping.
    // Remount/refetch silence comes from the cache, never from a placeholder.
  });
}

/**
 * Start-or-return (CHAT-01/D-09): POST /api/chats { listingId } — the server
 * creates the buyer's ONE room per (listing, buyer) or returns the SAME room
 * id; the CTA navigates to the returned id. A 409 (own listing, non-AVAILABLE
 * listing) surfaces the server message verbatim through parseApiError.
 */
export function useCreateRoom() {
  return useMutation({
    mutationFn: async ({ listingId }: { listingId: string }) => {
      const res = await apiFetch("/api/chats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listingId }),
      });
      if (!res.ok) {
        throw new Error(
          parseApiError(res.status, await res.text())?.message ??
            NETWORK_ERROR_COPY,
        );
      }
      return roomCreatedResponseSchema.parse(await res.json()).id;
    },
  });
}

/**
 * The D-12 room header strip payload: GET /api/chats/:roomId —
 * participant-only (404 parity for missing/foreign/tombstoned). A 404 carries
 * its status on the thrown ChatApiError so the room page selects the gone
 * state; every other failure is retryable.
 */
export function useChatRoom(roomId: string) {
  const status = useSession((s) => s.status);
  const userId = useSession((s) => s.user?.id ?? null);
  return useQuery({
    queryKey: ["chats", "room", userId, roomId],
    enabled: status === "authenticated",
    queryFn: async (): Promise<ChatRoomDetail> => {
      const res = await apiFetch(`/api/chats/${roomId}`);
      if (!res.ok) {
        await parseErrorResponse(res);
      }
      return chatRoomDetailSchema.parse(await res.json());
    },
  });
}

/**
 * Keyset message history (CHAT-02): GET /api/chats/:roomId/messages — newest
 * page first, 30 per page; the server's nextCursor is the RAW base64url token
 * for the next OLDER page (the "Load earlier messages" pageParam — 05-06's
 * fetchNextPage). Parsed through the shared page schema (the message
 * discriminated union included); a 404 carries its status (room gone).
 */
export function useChatMessages(roomId: string) {
  const status = useSession((s) => s.status);
  const userId = useSession((s) => s.user?.id ?? null);
  return useInfiniteQuery({
    queryKey: ["chats", "messages", userId, roomId],
    enabled: status === "authenticated",
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }): Promise<MessagesPage> => {
      const params = pageParam
        ? `?cursor=${encodeURIComponent(pageParam)}`
        : "";
      const res = await apiFetch(`/api/chats/${roomId}/messages${params}`);
      if (!res.ok) {
        await parseErrorResponse(res);
      }
      return messagesPageSchema.parse(await res.json());
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });
}

/**
 * The D-13 re-arm: POST /api/chats/:roomId/seen — stamps the caller's
 * lastSeenAt (membership-checked, 404 parity). Fire-and-forget on room open
 * (05-06 calls it); no cache writes, no invalidation.
 */
export function useMarkSeen(roomId: string) {
  return useMutation({
    mutationFn: async () => {
      const res = await apiFetch(`/api/chats/${roomId}/seen`, {
        method: "POST",
      });
      if (!res.ok) {
        throw new Error(
          parseApiError(res.status, await res.text())?.message ??
            NETWORK_ERROR_COPY,
        );
      }
      return true;
    },
  });
}

/**
 * The REST-first composer write (roadmap criterion 1): POST
 * /api/chats/:roomId/messages — the response body IS the server-truth message
 * (the fan-out payload shape). NO optimistic cache writes here — the send
 * lifecycle (optimistic bubble, retry, socket-echo dedupe) is 05-06's
 * composer concern built on this mutation's mutateAsync; consumers invalidate
 * the chats keys they render.
 */
export function usePostMessage(roomId: string) {
  return useMutation({
    mutationFn: async (body: string) => {
      const res = await apiFetch(`/api/chats/${roomId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
      if (!res.ok) {
        // The status rides the error so the composer can branch the 429
        // rate-limit alert from other failures (E6's two failure mounts).
        throw new ChatApiError(
          res.status,
          parseApiError(res.status, await res.text())?.message ??
            NETWORK_ERROR_COPY,
        );
      }
      return messageSchema.parse(await res.json());
    },
  });
}

// --- Offer mutations (CHAT-03 client half, 05-07) -------------------------------
// Server-truth posture (T-05-18, the 04-04 no-optimistic-flip rule extended to
// offers): offer resolution and listing status NEVER flip from this client —
// every mutation is plain POST + invalidation, and the UI re-renders from the
// refetched REST truth. A 409 loser self-corrects through the SAME
// invalidation (the T-04-07 posture).

/**
 * The room's server-truth caches: detail + history. "Invalidate the room"
 * means BOTH — the offer chips and action rows live in the messages cache
 * while the strip/badge live in the room detail cache. The presence and
 * outgoing slices are deliberately NOT touched (the presence query is an
 * enabled:false cache reader whose queryFn would wipe the advisory map if a
 * refetch ever ran).
 */
function invalidateRoomQueries(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: ["chats", "room"] });
  void queryClient.invalidateQueries({ queryKey: ["chats", "messages"] });
}

/**
 * The D-07 make/counter write: POST /api/chats/:roomId/offers { amount } —
 * the server supersedes the room's live offer (D-07) and returns the new
 * OFFER message as the fan-out payload. NO optimistic write — on success the
 * room + hub keys invalidate (the new card arrives via message:new too, and
 * the refetch re-renders the superseded predecessor's chip from server truth
 * even with the socket down).
 */
export function useMakeOffer(roomId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ amount }: { amount: number }) => {
      const res = await apiFetch(`/api/chats/${roomId}/offers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount }),
      });
      if (!res.ok) {
        // The status rides the error so the dialog can branch the 429
        // rate-limit copy from verbatim server failures (E8's slots).
        throw new ChatApiError(
          res.status,
          parseApiError(res.status, await res.text())?.message ??
            NETWORK_ERROR_COPY,
        );
      }
      return offerMessageSchema.parse(await res.json());
    },
    onSuccess: () => {
      invalidateRoomQueries(queryClient);
      void queryClient.invalidateQueries({ queryKey: ["chats", "rooms"] });
    },
  });
}

/**
 * The surfaces an offer RESOLUTION touches beyond the room (D-01/D-02): the
 * hub preview, the listing detail + feed, and every saved surface —
 * acceptance flips the listing to RESERVED everywhere, and each party's UI
 * re-renders that from REST, never from a payload.
 */
function invalidateOfferSurroundings(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: ["chats", "rooms"] });
  void queryClient.invalidateQueries({ queryKey: ["listing"] });
  void queryClient.invalidateQueries({ queryKey: ["listings"] });
  void queryClient.invalidateQueries({ queryKey: ["my-listings"] });
  void queryClient.invalidateQueries({ queryKey: ["favorites"] });
}

// Copywriting Contract row (binding): the accept/decline alert's fallback when
// no verbatim server message parses out of the response.
export const OFFER_CONFLICT_FALLBACK =
  "That didn't go through — the offer or listing just changed.";

async function resolveOffer(
  roomId: string,
  offerId: string,
  action: "accept" | "decline",
): Promise<void> {
  const res = await apiFetch(
    `/api/chats/${roomId}/offers/${offerId}/${action}`,
    { method: "POST" },
  );
  if (!res.ok) {
    // Verbatim server message when the body speaks the shared contract;
    // the fallback copy when it doesn't (parseApiError's UNKNOWN marker is
    // its "not the shared shape" answer — the alert never shows that
    // generic synthesis for a resolution failure).
    const parsed = parseApiError(res.status, await res.text());
    throw new ChatApiError(
      res.status,
      parsed && parsed.code !== "UNKNOWN"
        ? parsed.message
        : OFFER_CONFLICT_FALLBACK,
    );
  }
}

/**
 * The D-01 accept write: POST .../offers/:offerId/accept — the server's ONE
 * atomic transaction (AVAILABLE→RESERVED + auto-decline of every other
 * pending offer + the D-03 system notes). Server-truth only: NO optimistic
 * offer/status write. Success AND error run the SAME invalidation so the
 * chip, strip badge, and actions re-render current truth (T-04-07/T-05-18 —
 * the 409 loser self-corrects; the UI never guesses the outcome).
 */
export function useAcceptOffer(roomId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ offerId }: { offerId: string }) =>
      resolveOffer(roomId, offerId, "accept"),
    onSuccess: () => {
      invalidateRoomQueries(queryClient);
      invalidateOfferSurroundings(queryClient);
    },
    onError: () => {
      // 409 self-correction: a failed resolution STILL invalidates — the
      // room re-renders whatever the server says is true now.
      invalidateRoomQueries(queryClient);
      invalidateOfferSurroundings(queryClient);
    },
  });
}

/**
 * The decline write: POST .../offers/:offerId/decline — recoverable (the
 * buyer can re-offer), so no confirmation client-side. Same server-truth
 * invalidation posture as accept, success and error alike.
 */
export function useDeclineOffer(roomId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ offerId }: { offerId: string }) =>
      resolveOffer(roomId, offerId, "decline"),
    onSuccess: () => {
      invalidateRoomQueries(queryClient);
      invalidateOfferSurroundings(queryClient);
    },
    onError: () => {
      invalidateRoomQueries(queryClient);
      invalidateOfferSurroundings(queryClient);
    },
  });
}

// --- Cache helpers shared by the socket bridge and the composer (05-06) ----------
// The bridge (lib/socket.ts) appends validated fan-out rows and writes presence;
// the send lifecycle owns the optimistic outgoing slice. All writes go through
// these helpers so the cache shapes stay in ONE place. Identity segment rides the
// keys like every other chat query (04-review M-02 scoping).

/** The identity-scoped messages cache key (the useChatMessages shape). */
type MessagesKey = ["chats", "messages", string | null, string];

/** One optimistic send pending its REST ack: rendered opacity-60 with no
 * timestamp while "sending"; full-opacity with the destructive retry ring and
 * "Not sent. Tap to retry." once "failed" (E6). */
export interface OutgoingMessage {
  tempId: string;
  body: string;
  status: "sending" | "failed";
}

type OutgoingKey = ["chats", "outgoing", string | null, string];

/** The advisory presence map the bridge writes per room (["chats","presence",roomId]
 * -> Record<userId, online>) — D-14 truth, rendered in-room only, no business
 * decision consumes it client-side. */
export type RoomPresence = Record<string, boolean>;

type PresenceKey = ["chats", "presence", string];

function messagesKey(roomId: string): MessagesKey {
  return ["chats", "messages", useSession.getState().user?.id ?? null, roomId];
}

function outgoingKey(roomId: string): OutgoingKey {
  return ["chats", "outgoing", useSession.getState().user?.id ?? null, roomId];
}

/**
 * The validated fan-in (CHAT-02, T-05-15): append ONE schema-validated server
 * message into the room's messages cache. Dedupes by server id across every
 * page — the sender's REST ack and the socket echo carry the same row and
 * exactly one append survives, whichever arrives first. A new row lands at the
 * head of page 0 (the newest page, newest-first within) so the flattened
 * newest-last render reads it last. A cache-less room (history still loading)
 * gets a seeded single-page structure that the in-flight queryFn replaces.
 */
export function appendMessageToCache(
  queryClient: QueryClient,
  message: Message,
): void {
  const key = messagesKey(message.roomId);
  queryClient.setQueryData<InfiniteData<MessagesPage>>(key, (prev) => {
    if (!prev) {
      return {
        pages: [{ messages: [message], nextCursor: null }],
        pageParams: [null],
      };
    }
    const [newest, ...older] = prev.pages;
    if (!newest) return prev;
    if (
      prev.pages.some((page) => page.messages.some((m) => m.id === message.id))
    ) {
      return prev; // dedupe by server id — ack vs echo, one row survives
    }
    return {
      ...prev,
      pages: [{ ...newest, messages: [message, ...newest.messages] }, ...older],
    };
  });
  // Echo-before-ack: the sender's own echo can beat the HTTP response round
  // trip. Drop the matching optimistic twin (any status — a persisted echo
  // supersedes the entry) so the bubble never doubles for a frame.
  const myId = useSession.getState().user?.id ?? null;
  if (message.kind === "TEXT" && message.senderId === myId) {
    const oKey = outgoingKey(message.roomId);
    const outgoing = queryClient.getQueryData<OutgoingMessage[]>(oKey) ?? [];
    const index = outgoing.findIndex((entry) => entry.body === message.body);
    if (index >= 0) {
      queryClient.setQueryData<OutgoingMessage[]>(
        oKey satisfies QueryKey,
        outgoing.filter((_, i) => i !== index),
      );
    }
  }
}

/** Bridge write for presence:update (schema-validated upstream): advisory map upsert. */
export function setRoomPresence(
  queryClient: QueryClient,
  roomId: string,
  userId: string,
  online: boolean,
): void {
  const key: PresenceKey = ["chats", "presence", roomId];
  queryClient.setQueryData<RoomPresence>(key satisfies QueryKey, (prev) => ({
    ...prev,
    [userId]: online,
  }));
}

/**
 * The room header's presence read (CHAT-04, D-14): the counterpart's live-socket
 * truth from the bridge-written map. Pure cache reader — enabled:false never
 * fetches; the room header's dot/label renders the boolean (default OFFLINE
 * while the map is absent). Advisory UI only — no business decision consumes it.
 */
export function useRoomPresence(
  roomId: string,
  counterpartId: string,
): boolean {
  const query = useQuery({
    queryKey: ["chats", "presence", roomId] satisfies PresenceKey,
    queryFn: () => ({}) as RoomPresence, // never runs (enabled: false)
    enabled: false,
    select: (map: RoomPresence) => map[counterpartId] ?? false,
  });
  return query.data ?? false;
}

/** Composer write: a new optimistic entry joins the outgoing slice (E6). */
export function pushOutgoingMessage(
  queryClient: QueryClient,
  roomId: string,
  entry: OutgoingMessage,
): void {
  const key = outgoingKey(roomId);
  const prev = queryClient.getQueryData<OutgoingMessage[]>(key) ?? [];
  queryClient.setQueryData<OutgoingMessage[]>(key satisfies QueryKey, [
    ...prev,
    entry,
  ]);
}

/** Composer ack: the REST ack (or a superseding echo) retires the temp entry. */
export function removeOutgoingMessage(
  queryClient: QueryClient,
  roomId: string,
  tempId: string,
): void {
  const key = outgoingKey(roomId);
  const prev = queryClient.getQueryData<OutgoingMessage[]>(key) ?? [];
  queryClient.setQueryData<OutgoingMessage[]>(
    key satisfies QueryKey,
    prev.filter((entry) => entry.tempId !== tempId),
  );
}

/** Composer failure: the entry stays mounted, flagged for the retry ring (E6). */
export function markOutgoingFailed(
  queryClient: QueryClient,
  roomId: string,
  tempId: string,
): void {
  const key = outgoingKey(roomId);
  const prev = queryClient.getQueryData<OutgoingMessage[]>(key) ?? [];
  queryClient.setQueryData<OutgoingMessage[]>(
    key satisfies QueryKey,
    prev.map((entry) =>
      entry.tempId === tempId ? { ...entry, status: "failed" } : entry,
    ),
  );
}

/** Retry tap: the entry returns to the dimmed sending state while the POST
 * re-runs (E6 — tap retries the POST). */
export function markOutgoingSending(
  queryClient: QueryClient,
  roomId: string,
  tempId: string,
): void {
  const key = outgoingKey(roomId);
  const prev = queryClient.getQueryData<OutgoingMessage[]>(key) ?? [];
  queryClient.setQueryData<OutgoingMessage[]>(
    key satisfies QueryKey,
    prev.map((entry) =>
      entry.tempId === tempId ? { ...entry, status: "sending" } : entry,
    ),
  );
}

/**
 * The composer's optimistic-send slice read (E6): pure cache reader mirroring
 * the outgoing key shape — enabled:false never fetches; re-renders ride the
 * cache updates from push/remove/mark helpers and the bridge's echo prune.
 */
export function useOutgoingMessages(roomId: string): OutgoingMessage[] {
  const userId = useSession((s) => s.user?.id ?? null);
  const query = useQuery({
    queryKey: ["chats", "outgoing", userId, roomId] satisfies OutgoingKey,
    queryFn: () => [] as OutgoingMessage[], // never runs (enabled: false)
    enabled: false,
  });
  return query.data ?? [];
}
