import type { Server } from "socket.io";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  SocketData,
} from "@lnm/shared";
import * as chatRepo from "../repositories/chat.repo";
import { online, addSocket, removeSocket } from "./presence";

// The connection handler (CHAT-02/04, 05-03; RESEARCH Patterns 1+5): the socket layer's
// ENTIRE inbound surface. The only client→server business event is `chat:join` — there
// is no socket input-validation surface beyond the room id, because sockets NEVER
// persist anything (REST-first, roadmap criterion 1; ARCHITECTURE.md anti-pattern:
// business mutations over socket events).
//
// Room names are server-derived from verified facts only: `user:${userId}` from the
// handshake-authenticated identity (never the client), `chat:${roomId}` from a DB
// membership check (never trust client room names — ARCHITECTURE.md Anti-Pattern 5).
// A non-participant's chat:join is IGNORED — no join, no error, no existence leak (the
// same parity posture as the REST 404s).
//
// Presence is transition-only (RESEARCH Open Question 3 resolution): presence:update
// { roomId, userId, online } goes into chat:<roomId> ONLY on a participant's 0→1 or
// 1→0 socket-count transition, scoped to exactly the rooms the user participates in
// (chatRepo.listRoomIdsForUser). A freshly joined room additionally gets a current-
// presence snapshot for BOTH participants on the joining socket alone, so the room
// header dot (05-06) shows the truth immediately.
//
// CR-02 containment (05-10): every async socket path is self-contained — the gateway
// may log, never crash. Socket.io discards an async listener's returned promise and
// `void` does not catch, so a transient Neon/Prisma rejection would otherwise escape
// into Node 22's default unhandled-rejection exit and take the whole single process
// (REST + workers + sockets) down. The chat:join wrapper and broadcastPresence's
// try/catch keep every rejection local.

type AuthedIo = Server<
  ClientToServerEvents,
  ServerToClientEvents,
  never,
  SocketData
>;

/**
 * Fan a presence transition out to every room the user participates in. Room-scoped
 * booleans only — no socketId in the payload, no per-socket noise.
 *
 * CR-02 containment: presence is advisory — the listRoomIdsForUser DB read and the
 * emit loop are wrapped so a transient Neon/Prisma failure logs and swallows instead
 * of rejecting. The `void broadcastPresence(...)` call sites on connect/disconnect
 * then cannot produce unhandled rejections.
 */
async function broadcastPresence(
  io: AuthedIo,
  userId: string,
  onlineNow: boolean,
): Promise<void> {
  try {
    const rooms = await chatRepo.listRoomIdsForUser(userId);
    for (const { id } of rooms) {
      io.to(`chat:${id}`).emit("presence:update", {
        roomId: id,
        userId,
        online: onlineNow,
      });
    }
  } catch (err) {
    console.error("presence broadcast failed (advisory — swallowed)", err);
  }
}

export function registerHandlers(io: AuthedIo): void {
  io.on("connection", (socket) => {
    const userId = socket.data.userId;

    // The personal room: server-derived from the AUTHENTICATED identity — the channel
    // future phases (Phase 6 takedown notices) address a user through without any
    // client-supplied name ever being trusted.
    socket.join(`user:${userId}`);

    if (addSocket(userId, socket.id)) {
      void broadcastPresence(io, userId, true);
    }

    socket.on("chat:join", ({ roomId }) => {
      // The registration is SYNCHRONOUS: Socket.io's dispatch discards an async
      // listener's returned promise (CR-02), so the async body runs inside an
      // immediately-invoked wrapper whose .catch owns every rejection in the chain.
      void (async () => {
        // The membership door (the two-doors rule: the socket join mirrors every REST
        // read's check). A non-participant's join is IGNORED — never joins the room,
        // never errors, never leaks the room's existence. A REJECTED isParticipant
        // fails CLOSED exactly like a false one: the catch below returns without
        // joining, erroring to the client, or leaking existence.
        if (!(await chatRepo.isParticipant(userId, roomId))) {
          return;
        }
        socket.join(`chat:${roomId}`);

        // The join snapshot: current presence for BOTH participants, emitted to THIS
        // socket only — a freshly opened room shows the truth immediately without
        // waiting for the next transition (Pitfall 9's stale-dot fix on the read side).
        const room = await chatRepo.findRoomById(roomId);
        if (!room) {
          return; // vanished between the check and the read — nothing to snapshot
        }
        socket.emit("presence:update", {
          roomId,
          userId: room.buyerId,
          online: online(room.buyerId),
        });
        socket.emit("presence:update", {
          roomId,
          userId: room.sellerId,
          online: online(room.sellerId),
        });
      })().catch((err) => {
        // Join is advisory on failure (CR-02): log and return WITHOUT joining —
        // fail-closed, identical surface to the non-participant case.
        console.error("chat:join failed — join not granted (fail-closed)", err);
      });
    });

    socket.on("disconnect", () => {
      if (removeSocket(userId, socket.id)) {
        void broadcastPresence(io, userId, false);
      }
    });
  });
}
