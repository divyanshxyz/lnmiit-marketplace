import cookie from "cookie";
import type { ExtendedError, Socket } from "socket.io";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  SocketData,
} from "@lnm/shared";
import { verifyAccessToken } from "../api/middleware/requireAuth";
import { prisma } from "../lib/prisma";
import { ACCESS_COOKIE } from "../services/token.service";

// The handshake auth middleware (CHAT-02/04, 05-03; RESEARCH Pattern 1): requireAuth's
// guard sequence mirrored verbatim — the ONLY change is reading the access cookie off
// socket.handshake.headers.cookie (the handshake IS the initial HTTP request) and
// signaling failure with next(new Error("UNAUTHORIZED")) instead of AppError. One auth
// implementation, two doors: HS256-pinned verifyAccessToken (shared via the 05-03
// export) → fresh DB user load → tokenVersion mismatch rejects (the logout-all/ban
// kill-switch carries over at the NEXT handshake — accepted residual: a socket that
// outlives its token's 15-min expiry stays connected, safe because ALL business
// mutations are REST and requireAuth re-validates per request; T-05-07/09).
//
// Runs ONCE per connection — every socket.io reconnect is a new connection, so every
// reconnect re-authenticates with the CURRENT cookie (Research A6). A middleware
// rejection surfaces client-side as connect_error and does NOT auto-reconnect (the
// 05-06 bridge owns the one-silent-refresh + manual-reconnect recovery).
//
// The whole body sits in try/catch that collapses every failure class — missing cookie,
// malformed header, expired/bad-signature/wrong-alg token, unknown user, tokenVersion
// mismatch, even a DB error — into the ONE "UNAUTHORIZED" handshake error (requireAuth's
// one-401 shape; never leak WHICH class failed to an unauthenticated caller).

type AuthedSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  never,
  SocketData
>;

export function socketAuth(): (
  socket: AuthedSocket,
  next: (err?: ExtendedError) => void,
) => void {
  return async (socket, next) => {
    try {
      const raw = socket.handshake.headers.cookie;
      const token = raw ? (cookie.parse(raw)[ACCESS_COOKIE] ?? null) : null;
      const decoded = token ? verifyAccessToken(token) : null;
      if (!decoded?.sub) {
        return next(new Error("UNAUTHORIZED"));
      }
      const user = await prisma.user.findUnique({
        where: { id: String(decoded.sub) },
      });
      if (!user || user.tokenVersion !== decoded.ver) {
        return next(new Error("UNAUTHORIZED"));
      }
      socket.data.userId = user.id;
      return next();
    } catch {
      return next(new Error("UNAUTHORIZED"));
    }
  };
}
