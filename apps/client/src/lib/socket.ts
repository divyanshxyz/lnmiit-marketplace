import {
  chatRefreshReasonEnum,
  messageSchema,
  type ChatRefreshReason,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from "@lnm/shared";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { create } from "zustand";
import { io, type Socket } from "socket.io-client";
import { z } from "zod";
import { appendMessageToCache, setRoomPresence } from "../chats/chatsApi";
import { refreshSessionRecovery } from "./apiFetch";
import { useSession, type SessionStatus } from "../stores/session";

// Socket singleton + bridge (CHAT-02/04 client half, 05-06): the app's ONE
// socket.io connection. The singleton is module-scoped with autoConnect false —
// it never dials before the session resolves; the session store drives the
// lifecycle (authenticated -> connect; anonymous/logout -> disconnect — the
// 'io client disconnect' reason does not auto-reconnect, exactly what logout
// wants; needs-profile/loading stay disconnected). REST-first discipline: every
// mutation stays REST — the socket carries fan-out + presence ONLY, and every
// inbound payload passes its schema BEFORE any cache write (T-05-15);
// chat:refresh NEVER writes state — it only invalidates (server-truth posture,
// UI-SPEC E5/E9 + 04-04).

export const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io({
  withCredentials: true,
  autoConnect: false,
});

// Connection truth (E11): a tiny module store the bridge writes on the socket's
// connect/disconnect events and the room banner reads via useSocketConnected().
interface SocketConnectionState {
  connected: boolean;
  setConnected: (connected: boolean) => void;
}

const useSocketConnection = create<SocketConnectionState>()((set) => ({
  connected: false,
  setConnected: (connected) => set({ connected }),
}));

/** The room header's connection banner input — true only while a live socket exists. */
export function useSocketConnected(): boolean {
  return useSocketConnection((s) => s.connected);
}

// Fan-in payload schemas (T-05-15): every socket payload is validated BEFORE
// any cache write. messageSchema is the shared contract (05-01); the presence
// and refresh event shapes are declared locally (03-05 declare-locally
// precedent — the shared package owns the wire TYPES via ServerToClientEvents,
// and no shared zod schema exists for these two advisory events).
const presenceUpdateSchema = z.object({
  roomId: z.string().min(1),
  userId: z.string().min(1),
  online: z.boolean(),
});

const chatRefreshEventSchema = z.object({
  roomId: z.string().min(1),
  reason: chatRefreshReasonEnum,
});

// chat:refresh invalidation map — the payload NEVER writes state. Each reason
// invalidates the prefixes whose surfaces render the changed truth: "chats"
// covers the room detail + history + hub subtree; the listing family mirrors
// 04-04's invalidateStatusSurfaces (status is rendered there too).
const REFRESH_INVALIDATIONS: Record<ChatRefreshReason, QueryKey[]> = {
  "offer-resolved": [["chats"], ["listing"], ["my-listings"]],
  "listing-status": [["listing"], ["listings"], ["my-listings"], ["favorites"]],
  "offer-new": [["chats"]],
  // 06-02 (SAFE-03/D-13): a takedown landed — the committed system note must surface
  // live in open rooms AND the hub (["chats"] — the reason "listing-status" omits it,
  // which is exactly why a new reason exists, Pitfall 5), plus the listing + seller
  // surfaces the tombstone touches (mirroring the listing-status treatment).
  moderation: [
    ["chats"],
    ["listing"],
    ["listings"],
    ["my-listings"],
    ["favorites"],
  ],
};

// Loop cap (Pitfall 3): middleware denial does NOT auto-reconnect — the bridge
// runs AT MOST one silent session refresh + manual reconnect per episode; the
// flag resets only on a successful connect (a still-denied handshake can never
// loop the recovery).
let socketRecovering = false;

/**
 * The phase's single socket entry point: registers ALL listeners and the
 * session-driven lifecycle, called ONCE from App's root effect (mount-once).
 * Returns the cleanup that unsubscribes the session subscription — the event
 * listeners stay registered for the singleton's life (Pitfall 4 forbids
 * re-registration; a re-init REPLACES each handler instead of stacking, so a
 * StrictMode double-mount or a fresh test QueryClient can never double-append).
 */
export function initSocketBridge(queryClient: QueryClient): () => void {
  socket.off("message:new");
  socket.on("message:new", (payload) => {
    const parsed = messageSchema.safeParse(payload);
    if (!parsed.success) return; // forged/malformed fan-out never touches a cache
    appendMessageToCache(queryClient, parsed.data);
  });

  socket.off("chat:refresh");
  socket.on("chat:refresh", (payload) => {
    const parsed = chatRefreshEventSchema.safeParse(payload);
    if (!parsed.success) return;
    // Invalidation ONLY — offers/status re-render from REST server truth (E9).
    for (const prefix of REFRESH_INVALIDATIONS[parsed.data.reason]) {
      void queryClient.invalidateQueries({ queryKey: prefix });
    }
  });

  socket.off("presence:update");
  socket.on("presence:update", (payload) => {
    const parsed = presenceUpdateSchema.safeParse(payload);
    if (!parsed.success) return;
    // Advisory UI only (D-14) — no business decision consumes this client-side.
    setRoomPresence(
      queryClient,
      parsed.data.roomId,
      parsed.data.userId,
      parsed.data.online,
    );
  });

  // Reserved-event handlers register directly (their keys live outside
  // ServerToClientEvents) — same replace-then-register discipline.
  socket.off("connect");
  socket.on("connect", () => {
    socketRecovering = false; // episode over — re-arm the recovery loop cap
    useSocketConnection.getState().setConnected(true);
    // Refetch-on-reconnect (STACK posture): history/hub/room resume against
    // server truth so a socket drop loses nothing.
    void queryClient.invalidateQueries({ queryKey: ["chats"] });
  });

  socket.off("disconnect");
  socket.on("disconnect", () => {
    useSocketConnection.getState().setConnected(false);
  });

  socket.off("connect_error");
  socket.on("connect_error", () => {
    if (socketRecovering) return; // at most ONE recovery attempt per episode
    if (useSession.getState().status !== "authenticated") return;
    socketRecovering = true;
    void refreshSessionRecovery().then((outcome) => {
      if (outcome === "ok") socket.connect();
      // "ended": the store already flipped anonymous — the session
      // subscription below disconnects. "offline": a thrown fetch (network
      // down) — the session is NOT declared ended and socket.io's transport
      // reconnection keeps trying on its own.
    });
  });

  // Session-driven lifecycle, evaluated on every status TRANSITION (and once at
  // init so a bridge mounted after boot resolution still connects).
  const applyLifecycle = (status: SessionStatus): void => {
    if (status === "authenticated") socket.connect();
    else socket.disconnect();
  };
  applyLifecycle(useSession.getState().status);
  const unsubscribe = useSession.subscribe((state, prev) => {
    if (state.status !== prev.status) applyLifecycle(state.status);
  });

  return unsubscribe;
}
