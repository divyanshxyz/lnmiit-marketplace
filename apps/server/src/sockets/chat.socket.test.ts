import { createServer, type Server as HttpServer } from "node:http";
import type { Response } from "express";
import type { Socket as ClientSocket } from "socket.io-client";
import { io as ioc } from "socket.io-client";
import type { Server as IoServer } from "socket.io";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { messageSchema } from "@lnm/shared";
import { createSocketServer } from "./io";
import * as chatService from "../services/chat.service";

// The producer seam is stubbed (the 02-03 isolation contract): postMessage now fans
// the D-13 offline email through the shared "mail" queue, whose real instance belongs
// to mail.worker.test.ts — a live worker there consumes every pending job.
vi.mock("../workers/queues", () => ({
  mailQueue: { add: vi.fn().mockResolvedValue(undefined) },
}));
import { ACCESS_COOKIE, issueSession } from "../services/token.service";
import { prisma } from "../lib/prisma";

// The CHAT-02/04 socket integration harness (05-03): the OFFICIAL socket.io testing
// pattern — a plain node:http server per suite (NEVER the dev composition root —
// createSocketServer is the importable factory precisely so tests can build their own
// server), real socket.io-client connections, and a waitFor helper wrapping
// socket.on-with-filter (NEVER arbitrary sleeps — every await is anchored to the event
// it waits for). Runs on REAL Neon: suffix-scoped fixtures + CR-01-guarded cleanup, the
// listing-transitions.db.test.ts idiom. The two postMessage calls exercise the REAL
// rate limiter (rl:chat:msg, 30/5min) — suffix-scoped users start with empty windows
// and two calls sit far under the cap (the transitions.db.test.ts real-limiter
// precedent).
//
// Deterministic sequencing note: the plan's presence cases are asserted as (e) 0→1 and
// (f) 1→0, but (f) RUNS FIRST — the seller must be offline for their reconnect in (e)
// to BE the 0→1 transition, and (f)'s disconnect is itself anchored by the buyer's
// online:false receipt, so the (e) reconnect cannot race a stale socket. Case order
// within the file: handshake (a/b) → fan-out + membership door (c/d) → 1→0 (f) → 0→1
// (e) → join snapshot (g).

const waitForTimeoutMs = 10_000; // Neon cold start tolerance (vitest timeout is 30s)
const silenceWindowMs = 500; // bounded absence check — see expectSilence below

interface PresencePayload {
  roomId: string;
  userId: string;
  online: boolean;
}

/** Await the next event matching the predicate; re-arms past non-matching payloads. */
function waitFor<T>(
  client: ClientSocket,
  event: string,
  predicate: (payload: T) => boolean = () => true,
  timeoutMs = waitForTimeoutMs,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.off(event, handler);
      reject(new Error(`waitFor timeout: ${event}`));
    }, timeoutMs);
    const handler = (payload: T) => {
      if (!predicate(payload)) return; // keep waiting — that was not the event
      clearTimeout(timer);
      client.off(event, handler);
      resolve(payload);
    };
    client.on(event, handler);
  });
}

/**
 * Assert NO event arrives within a bounded window AFTER an ordering anchor: the
 * preceding waitFor in the same test proved the server already flushed the emissions
 * under test (a fan-out into the room, or a handler's completed unicast), so anything
 * the subject was wrongly included in would have been enqueued in that same flush and
 * delivered on-host well inside 500ms. This is a deliberate silence probe anchored by
 * proof of emission — not a sleep used to await an event.
 */
async function expectSilence(
  client: ClientSocket,
  events: string[],
  windowMs = silenceWindowMs,
): Promise<void> {
  const seen: string[] = [];
  const handlers = new Map<string, (payload: unknown) => void>();
  for (const event of events) {
    const handler = (payload: unknown) => {
      seen.push(`${event}:${JSON.stringify(payload)}`);
    };
    handlers.set(event, handler);
    client.on(event, handler);
  }
  await new Promise((resolve) => setTimeout(resolve, windowMs));
  for (const [event, handler] of handlers) {
    client.off(event, handler);
  }
  expect(seen).toEqual([]);
}

function waitForConnect(client: ClientSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("waitForConnect timeout")),
      waitForTimeoutMs,
    );
    client.once("connect", () => {
      clearTimeout(timer);
      resolve();
    });
    client.once("connect_error", (err: Error) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

/** Mint a real access cookie for a fixture user directly (no OTP round-trip). */
async function mintAccessCookie(userId: string): Promise<string> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const jar: Record<string, string> = {};
  const fakeRes = {
    cookie: (name: string, value: string) => {
      jar[name] = value;
    },
  } as unknown as Response;
  await issueSession(fakeRes, user);
  const token = jar[ACCESS_COOKIE];
  if (!token) throw new Error("issueSession set no access cookie");
  return token;
}

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const sellerEmail = `sock-seller-${suffix}@lnmiit.ac.in`;
const buyerEmail = `sock-buyer-${suffix}@lnmiit.ac.in`;
const intruderEmail = `sock-intruder-${suffix}@lnmiit.ac.in`;
const googleSockEmail = `sock-google-${suffix}@lnmiit.ac.in`;
let sellerId: string;
let buyerId: string;
let intruderId: string;
let googleSockId: string; // 16-04 parity case (b2): a googleId-bearing fixture user
let roomIdFanout: string; // cases c/d/f — both participants join
let roomIdPresence: string; // cases f/e — the 1→0 / 0→1 pair
let roomIdSnapshot: string; // case g — the fresh-join snapshot

let httpServer: HttpServer;
let ioServer: IoServer;
let port: number;
const liveClients: ClientSocket[] = [];

beforeAll(async () => {
  const seller = await prisma.user.create({
    data: { email: sellerEmail },
    select: { id: true },
  });
  sellerId = seller.id;
  const buyer = await prisma.user.create({
    data: { email: buyerEmail },
    select: { id: true },
  });
  buyerId = buyer.id;
  const intruder = await prisma.user.create({
    data: { email: intruderEmail },
    select: { id: true },
  });
  intruderId = intruder.id;
  // 16-04 (AUTH-10 parity): the Google-door fixture — googleId set, everything else
  // the OTP-door shape. A Google-minted session must authorize the handshake exactly
  // as an OTP one does (nothing downstream learns Google exists).
  const googleSock = await prisma.user.create({
    data: { email: googleSockEmail, googleId: `google-sub-${suffix}-sock` },
    select: { id: true },
  });
  googleSockId = googleSock.id;

  const listingIds: string[] = [];
  // One listing PER room: ChatRoom's @@unique([listingId, buyerId]) admits one room
  // per (listing, buyer) pair, and every case room shares the same buyer — so each
  // room gets its own listing (all owned by the fixture seller, as a real room set is).
  for (const name of ["fanout", "presence", "snapshot"]) {
    const listing = await prisma.listing.create({
      data: {
        sellerId,
        slug: `sock-listing-${name}-${suffix}`,
        title: `Socket harness listing (${name})`,
        description: "Created by chat.socket.test.ts",
        category: "MISC",
        price: 100_000,
        condition: "GOOD",
        hostel: "GH",
        images: {
          create: [
            { publicId: `listings/sock-${name}-${suffix}`, sortOrder: 0 },
          ],
        },
      },
      select: { id: true },
    });
    listingIds.push(listing.id);
  }
  const rooms = await Promise.all(
    listingIds.map((listingId) =>
      prisma.chatRoom.create({
        data: { listingId, buyerId, sellerId },
        select: { id: true },
      }),
    ),
  );
  roomIdFanout = rooms[0]!.id;
  roomIdPresence = rooms[1]!.id;
  roomIdSnapshot = rooms[2]!.id;

  httpServer = createServer();
  ioServer = createSocketServer(httpServer); // arms the 05-01 seam IN THIS PROCESS
  await new Promise<void>((resolve) => httpServer.listen(0, resolve));
  port = (httpServer.address() as { port: number }).port;
});

afterAll(async () => {
  for (const client of liveClients) {
    client.disconnect();
  }
  // io.close() disconnects every client AND closes the underlying HTTP server
  // (Pattern 7) — awaited so the suite never leaves sockets dangling into the next
  // file (server vitest files run sequentially on one worker).
  if (ioServer) {
    await ioServer.close();
  }
  // Cleanup guard (01-REVIEW CRITICAL CR-01, copied verbatim): a failed beforeAll
  // leaves the fixture ids unset — Prisma deleteMany ignores `undefined` filters, so
  // an unguarded cleanup would wipe every User/Listing row on the shared Neon branch.
  if (sellerId && buyerId && intruderId && googleSockId && roomIdFanout) {
    await prisma.chatRoom.deleteMany({
      where: { id: { in: [roomIdFanout, roomIdPresence, roomIdSnapshot] } },
    });
    await prisma.listing.deleteMany({ where: { sellerId } });
    await prisma.user.deleteMany({
      where: { id: { in: [sellerId, buyerId, intruderId, googleSockId] } },
    });
  }
  await prisma.$disconnect();
});

describe("chat socket gateway (CHAT-02/04 integration)", () => {
  // Persistent handles: the buyer connects in (c) and stays live through (g); the
  // seller's case-c socket lives through (d) and is DISCONNECTED in (f); the case-e
  // seller reconnect lives through (g).
  let buyerClient: ClientSocket;
  let sellerClient: ClientSocket;
  let sellerReconnectClient: ClientSocket;

  it("(a) rejects a handshake with NO cookie — connect_error, never connected", async () => {
    const anonymous = ioc(`http://localhost:${port}`, { forceNew: true });
    liveClients.push(anonymous);
    const error = await new Promise<Error>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("no connect_error arrived")),
        waitForTimeoutMs,
      );
      anonymous.once("connect_error", (err: Error) => {
        clearTimeout(timer);
        resolve(err);
      });
      anonymous.once("connect", () => {
        clearTimeout(timer);
        reject(new Error("an unauthenticated handshake must NOT connect"));
      });
    });
    // The middleware's single collapsed failure class (T-05-07 mitigation shape).
    expect(error.message).toBe("UNAUTHORIZED");
    expect(anonymous.connected).toBe(false);
    anonymous.disconnect();
  });

  it("(b) admits a handshake with a valid buyer cookie and stays quiet on connect", async () => {
    const caseBuyer = ioc(`http://localhost:${port}`, {
      forceNew: true,
      extraHeaders: {
        cookie: `${ACCESS_COOKIE}=${await mintAccessCookie(buyerId)}`,
      },
    });
    liveClients.push(caseBuyer);
    await waitForConnect(caseBuyer);
    expect(caseBuyer.connected).toBe(true);
    // A bare connect emits NOTHING to the socket itself: no spurious message:new /
    // chat:refresh / presence:update before any join (the silence window is anchored
    // by the connect itself — the handshake completed, and any spurious welcome would
    // ride its immediate afterglow).
    await expectSilence(caseBuyer, [
      "message:new",
      "chat:refresh",
      "presence:update",
    ]);
    caseBuyer.disconnect();
  });

  it("(b2) admits a GOOGLE-MINTED session — a googleId-bearing user's access cookie authorizes the handshake (AUTH-10 parity, 16-04)", async () => {
    // The parity case: issueSession mints this fixture's access token through the
    // SAME seam the Google callback calls (16-04's callback chain ends there), and
    // socketAuth's fresh-DB-load handshake resolves the googleId-bearing row without
    // ever learning Google exists. Assertion shape mirrors case (b) exactly.
    const googleClient = ioc(`http://localhost:${port}`, {
      forceNew: true,
      extraHeaders: {
        cookie: `${ACCESS_COOKIE}=${await mintAccessCookie(googleSockId)}`,
      },
    });
    liveClients.push(googleClient);
    await waitForConnect(googleClient);
    expect(googleClient.connected).toBe(true);
    // A bare connect emits NOTHING to the socket itself — identical posture for a
    // Google-minted session (byte-indistinguishable downstream, roadmap criterion 1).
    await expectSilence(googleClient, [
      "message:new",
      "chat:refresh",
      "presence:update",
    ]);
    googleClient.disconnect();
  });

  it("(c) fans a REST-persisted message out to the other participant — schema-validated, no refresh", async () => {
    // Tokens are minted BEFORE any client exists: a connect listener must attach in
    // the SAME synchronous block as client creation — an await between them (e.g. a
    // second mint) lets the "connect" event fire before waitForConnect listens, and
    // the wait times out even though the server completed the handshake.
    const buyerToken = await mintAccessCookie(buyerId);
    const sellerToken = await mintAccessCookie(sellerId);
    buyerClient = ioc(`http://localhost:${port}`, {
      forceNew: true,
      extraHeaders: { cookie: `${ACCESS_COOKIE}=${buyerToken}` },
    });
    const buyerConnected = waitForConnect(buyerClient);
    sellerClient = ioc(`http://localhost:${port}`, {
      forceNew: true,
      extraHeaders: { cookie: `${ACCESS_COOKIE}=${sellerToken}` },
    });
    const sellerConnected = waitForConnect(sellerClient);
    liveClients.push(buyerClient, sellerClient);
    await Promise.all([buyerConnected, sellerConnected]);

    // Both participants join. Join completion is proven by the SNAPSHOT (the handler's
    // last act) — the seller snapshot line can only originate inside chat:join, so its
    // arrival anchors the join without sleeps. The buyer's own earlier 0→1 broadcast
    // may interleave a {buyer, online: true} row for this room; the seller-snapshot
    // predicate filters that out.
    buyerClient.emit("chat:join", { roomId: roomIdFanout });
    sellerClient.emit("chat:join", { roomId: roomIdFanout });
    const buyerSawSellerSnapshot = waitFor<PresencePayload>(
      buyerClient,
      "presence:update",
      (p) => p.roomId === roomIdFanout && p.userId === sellerId,
    );
    const sellerSawBuyerSnapshot = waitFor<PresencePayload>(
      sellerClient,
      "presence:update",
      (p) => p.roomId === roomIdFanout && p.userId === buyerId,
    );
    await Promise.all([buyerSawSellerSnapshot, sellerSawBuyerSnapshot]);

    // THE fan-out proof (roadmap criterion 1): the SERVICE persists over REST (the
    // same function POST /api/chats/:roomId/messages calls) — no socket emit anywhere
    // in the test — and the seller's socket receives message:new straight from the
    // post-commit seam, payload valid against the shared union.
    const sellerGotMessage = waitFor<unknown>(sellerClient, "message:new");
    const posted = await chatService.postMessage(
      buyerId,
      roomIdFanout,
      "Live fan-out proof",
    );
    const received = await sellerGotMessage;

    const parsed = messageSchema.safeParse(received);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual(posted); // the committed row IS the wire payload
      expect(parsed.data.kind).toBe("TEXT");
    }
  });

  it("(d) ignores a non-participant's chat:join — no room, no snapshot, no fan-out", async () => {
    const intruderClient = ioc(`http://localhost:${port}`, {
      forceNew: true,
      extraHeaders: {
        cookie: `${ACCESS_COOKIE}=${await mintAccessCookie(intruderId)}`,
      },
    });
    liveClients.push(intruderClient);
    await waitForConnect(intruderClient);

    // The membership door: the join is IGNORED server-side (never joins the room,
    // never errors — no existence leak; ARCHITECTURE.md anti-pattern 5).
    intruderClient.emit("chat:join", { roomId: roomIdFanout });

    // The seller's message:new receipt is the ordering anchor: the same io.emit
    // flushed the whole room, so a wrongly-joined intruder would have received its
    // copy inside the silence window.
    const sellerGotMessage = waitFor<unknown>(sellerClient, "message:new");
    await chatService.postMessage(
      buyerId,
      roomIdFanout,
      "Membership door probe",
    );
    await sellerGotMessage;
    await expectSilence(intruderClient, ["message:new", "presence:update"]);
  });

  it("(f) broadcasts presence 1→0 into the participant's room when the seller disconnects", async () => {
    // The case-c seller socket is still connected (cases c/d left it live). Its
    // disconnect IS the 1→0 transition — anchored by the buyer's receipt, which also
    // proves the server fully processed the disconnect before any later case runs.
    const buyerGotOffline = waitFor<PresencePayload>(
      buyerClient,
      "presence:update",
      (p) => p.roomId === roomIdFanout && p.userId === sellerId && !p.online,
    );
    sellerClient.disconnect();
    const payload = await buyerGotOffline;
    expect(payload).toEqual({
      roomId: roomIdFanout,
      userId: sellerId,
      online: false,
    });
  });

  it("(e) broadcasts presence 0→1 into the shared room when the seller reconnects", async () => {
    // The buyer (still connected) joins the presence room FIRST — completion anchored
    // by the snapshot's seller line (the seller is offline now → online: false).
    buyerClient.emit("chat:join", { roomId: roomIdPresence });
    await waitFor<PresencePayload>(
      buyerClient,
      "presence:update",
      (p) => p.roomId === roomIdPresence && p.userId === sellerId,
    );

    // Now the seller's reconnect IS the 0→1: the case-f disconnect emptied their Set,
    // and that emptying was anchored by the buyer's online:false receipt above.
    const buyerGotOnline = waitFor<PresencePayload>(
      buyerClient,
      "presence:update",
      (p) => p.roomId === roomIdPresence && p.userId === sellerId && p.online,
    );
    sellerReconnectClient = ioc(`http://localhost:${port}`, {
      forceNew: true,
      extraHeaders: {
        cookie: `${ACCESS_COOKIE}=${await mintAccessCookie(sellerId)}`,
      },
    });
    liveClients.push(sellerReconnectClient);
    await waitForConnect(sellerReconnectClient);
    const payload = await buyerGotOnline;
    // The room-scoped boolean payload — no socketId, no per-socket noise (RESEARCH
    // Open Question 3 resolution).
    expect(payload).toEqual({
      roomId: roomIdPresence,
      userId: sellerId,
      online: true,
    });
  });

  it("(g) snapshots BOTH participants' presence to a freshly joining socket only", async () => {
    // The seller (connected since case e) is in the presence room but NOT in the
    // snapshot room; a wrongly-broadcast snapshot (io.to instead of socket.emit)
    // would reach them. The buyer's receipt of BOTH snapshot lines anchors handler
    // completion, and the seller's silence proves the snapshot is joining-socket-only.
    const buyerGotSelf = waitFor<PresencePayload>(
      buyerClient,
      "presence:update",
      (p) => p.roomId === roomIdSnapshot && p.userId === buyerId,
    );
    const buyerGotSeller = waitFor<PresencePayload>(
      buyerClient,
      "presence:update",
      (p) => p.roomId === roomIdSnapshot && p.userId === sellerId,
    );
    const sellerGotNothing = expectSilence(sellerReconnectClient, [
      "presence:update",
    ]);

    buyerClient.emit("chat:join", { roomId: roomIdSnapshot });
    const [selfRow, sellerRow] = await Promise.all([
      buyerGotSelf,
      buyerGotSeller,
      sellerGotNothing,
    ]);

    // Both participants, both CURRENTLY online (buyer connected since case c, seller
    // since case e) — the Map lookup is the truth the room header dot renders.
    expect(selfRow).toEqual({
      roomId: roomIdSnapshot,
      userId: buyerId,
      online: true,
    });
    expect(sellerRow).toEqual({
      roomId: roomIdSnapshot,
      userId: sellerId,
      online: true,
    });
  });
});
