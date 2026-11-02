import type { ServerToClientEvents } from "@lnm/shared";

// The emit-after-commit seam (CHAT-02, 05-01; RESEARCH Pattern 2) — the
// Services ↔ Socket.io edge ARCHITECTURE.md draws: services persist through the
// repository FIRST, then call emitToRoom. Sockets NEVER persist (roadmap criterion 1 —
// REST-first ordering) — the seam is fan-out only and strictly post-commit; no service
// ever calls it inside a transaction (the 5s interactive-tx cliff).
//
// Deliberately a NO-OP while io is unwired: every service and route test in 05-01 runs
// without a socket; 05-03's createSocketServer calls setIo(io) to arm it on the shared
// http.Server.
//
// T-05-SC (zero new packages in THIS plan — socket.io installs in 05-03): the stored
// reference is typed as a narrow STRUCTURAL slice of the surface the seam needs
// (`io.to(room).emit(event, payload)`) rather than importing socket.io's Server type.
// The real Server satisfies this structurally when 05-03 wires it (method params are
// bivariant); any residual cast stays local to 05-03's composition.

/** The narrow structural slice of the socket.io Server this seam fans out through. */
interface RoomEmitter {
  to(room: string): {
    emit(event: string, payload: unknown): unknown;
  };
}

let ioRef: RoomEmitter | null = null;

/** Arm the seam — called ONCE by 05-03's socket composition (never per-request). */
export function setIo(io: RoomEmitter): void {
  ioRef = io;
}

/**
 * Fan a COMMITTED payload out to a room (services use `chat:<roomId>`).
 * `io.to(room)` — not `socket.to` — deliberately: the sender's OTHER tabs stay in the
 * loop (multi-tab sync), and clients dedupe the socket echo of their own message
 * against the REST ack by server id. No-op while io is unwired.
 */
export function emitToRoom(
  room: string,
  event: keyof ServerToClientEvents,
  payload: unknown,
): void {
  ioRef?.to(room).emit(event, payload);
}
