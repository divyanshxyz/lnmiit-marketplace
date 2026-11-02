import type http from "http";
import { Server } from "socket.io";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  SocketData,
} from "@lnm/shared";
import { env } from "../config/env";
import { registerHandlers } from "./handlers";
import { setIo } from "./emitter";
import { socketAuth } from "./socketAuth";

// The socket gateway factory (CHAT-02/04, 05-03; RESEARCH Pattern 1): builds the typed
// Socket.io Server on the composition root's ONE shared http.Server — never a second
// listener — and wires, in order: CORS (origin env.CLIENT_URL + credentials — NEVER a
// wildcard origin with credentials, T-05-08 CSWSH mitigation; SameSite=Lax already keeps
// cross-site handshakes cookie-free), the handshake auth middleware, the connection
// handlers, and finally setIo(io) — the 05-01 emitter seam goes LIVE here, at this one
// wiring point: every emitToRoom call in chat/offer services fans out for real from the
// moment createSocketServer runs. Dev composition: index.ts calls this once with its
// server; the integration harness (chat.socket.test.ts) builds its own http.Server and
// calls the same factory — the dev composition root is NEVER imported by tests.
//
// The vite dev proxy already forwards /socket.io with ws: true + rewriteWsOrigin
// (vite.config.ts:21-26) — no client-config change needed for polling+websocket
// through the proxy (Pitfall 2's warning signs stay absent).

export function createSocketServer(httpServer: http.Server) {
  const io = new Server<
    ClientToServerEvents,
    ServerToClientEvents,
    never,
    SocketData
  >(httpServer, {
    cors: { origin: env.CLIENT_URL, credentials: true },
  });
  io.use(socketAuth());
  registerHandlers(io);
  setIo(io); // the 05-01 seam is armed — REST persists, the socket fans out
  return io;
}
