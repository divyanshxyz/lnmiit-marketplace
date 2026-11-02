import {
  chatRoomDetailSchema,
  chatRoomsResponseSchema,
  messageSchema,
  messagesPageSchema,
  roomCreatedResponseSchema,
  type ChatRoomDetail,
  type ChatRoomSummary,
  type MessagesPage,
} from "@lnm/shared";
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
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
        throw new Error(
          parseApiError(res.status, await res.text())?.message ??
            NETWORK_ERROR_COPY,
        );
      }
      return messageSchema.parse(await res.json());
    },
  });
}
