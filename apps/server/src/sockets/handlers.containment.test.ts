import { createServer, type Server as HttpServer } from "node:http";
import type { Response } from "express";
import type { Socket as ClientSocket } from "socket.io-client";
import { io as ioc } from "socket.io-client";
import type { Server as IoServer } from "socket.io";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createSocketServer } from "./io";

// The ONLY mocked seam: the chat repo's three probe functions whose rejections CR-02
// identified as the gateway's unhandled-rejection crash paths. socketAuth's prisma
// user lookup and the in-memory presence Map stay REAL — this suite proves the
// HANDLERS contain a rejected probe, not that auth or presence tolerate one.
vi.mock("../repositories/chat.repo", () => ({
  isParticipant: vi.fn(),
  findRoomById: vi.fn(),
  listRoomIdsForUser: vi.fn(),
}));
import * as chatRepo from "../repositories/chat.repo";
import { ACCESS_COOKIE, issueSession } from "../services/token.service";
import { prisma } from "../lib/prisma";

// The CR-02 behavioral containment suite (05-10): the official socket.io harness
// (chat.socket.test.ts idiom) — a plain node:http server per suite (NEVER the dev
// composition root), createSocketServer's own wiring (io.ts registers the handlers),
// one suffix-scoped Neon fixture user for the handshake cookie — over a PROCESS-LEVEL
// rejection recorder. The recorder is the containment's observable proof: an array
// plus a named handler attached in beforeAll and removed (that exact handler) in
// afterAll. Node 22 defaults to --unhandled-rejections=throw, so BEFORE this plan any
// rejected probe below would have crashed the test process outright; with the recorder
// attached (which itself replaces the default throw, per the index.ts backstop's own
// mechanism) the assertion is the negative one: the recorder stays EMPTY — no
// rejection ever escaped the gateway to reach process-level machinery.
//
// Both cases use the bounded-absence window (~500ms) anchored by the connect event —
// the expectSilence justification from chat.socket.test.ts: connect proves the server
// flushed the handshake, so any wrongly-propagated rejection/snapshot from the subject
// would land on-host well inside the window.

const waitForTimeoutMs = 10_000; // Neon cold start tolerance (vitest timeout is 30s)
const silenceWindowMs = 500; // bounded absence check — the expectSilence idiom

const mockedIsParticipant = vi.mocked(chatRepo.isParticipant);
const mockedFindRoomById = vi.mocked(chatRepo.findRoomById);
const mockedListRoomIdsForUser = vi.mocked(chatRepo.listRoomIdsForUser);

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
const userEmail = `sock-contain-${suffix}@lnmiit.ac.in`;
let userId: string;

let httpServer: HttpServer;
let ioServer: IoServer;
let port: number;

/** The process-level rejection recorder — the suite's crash-escape oracle. */
const escapedRejections: unknown[] = [];
const recordRejection = (reason: unknown) => {
  escapedRejections.push(reason);
};

beforeAll(async () => {
  const user = await prisma.user.create({
    data: { email: userEmail },
    select: { id: true },
  });
  userId = user.id;

  // Attach the recorder FIRST so nothing between here and afterAll can slip past it.
  process.on("unhandledRejection", recordRejection);

  // Happy-path defaults: every case overrides exactly the probe it rejects.
  mockedIsParticipant.mockResolvedValue(true);
  mockedFindRoomById.mockResolvedValue(null);
  mockedListRoomIdsForUser.mockResolvedValue([]);

  httpServer = createServer();
  ioServer = createSocketServer(httpServer); // io.ts wires registerHandlers itself
  await new Promise<void>((resolve) => httpServer.listen(0, resolve));
  port = (httpServer.address() as { port: number }).port;
});

afterAll(async () => {
  // Remove the EXACT handler we attached (never process.removeAllListeners — the
  // index.ts backstop's contract is untouched by tests; nothing else here owns one).
  process.off("unhandledRejection", recordRejection);
  vi.restoreAllMocks();

  // io.close() disconnects every client AND closes the underlying HTTP server
  // (Pattern 7) — awaited so the suite never leaves sockets dangling into the next
  // file (server vitest files run sequentially on one worker).
  if (ioServer) {
    await ioServer.close();
  }
  // Cleanup guard (01-REVIEW CRITICAL CR-01, copied verbatim): a failed beforeAll
  // leaves the fixture id unset — Prisma deleteMany ignores `undefined` filters, so
  // an unguarded cleanup would wipe every User row on the shared Neon branch.
  if (userId) {
    await prisma.user.deleteMany({ where: { id: userId } });
  }
  await prisma.$disconnect();
});

describe("socket gateway CR-02 containment (rejected probes cannot crash)", () => {
  it("(1) JOIN FAILURE — a rejected isParticipant fails closed: no join, no snapshot, socket stays connected, nothing escapes", async () => {
    mockedIsParticipant.mockRejectedValue(new Error("neon down"));

    const client = ioc(`http://localhost:${port}`, {
      forceNew: true,
      extraHeaders: {
        cookie: `${ACCESS_COOKIE}=${await mintAccessCookie(userId)}`,
      },
    });
    await waitForConnect(client); // the anchor: the handshake is fully flushed

    // Any presence:update here would mean a snapshot leaked past the failed door.
    let sawSnapshot: unknown = null;
    const onSnapshot = (payload: unknown) => {
      sawSnapshot = payload;
    };
    client.on("presence:update", onSnapshot);

    client.emit("chat:join", { roomId: "any-room-id" });
    await new Promise((resolve) => setTimeout(resolve, silenceWindowMs));
    client.off("presence:update", onSnapshot);

    // The membership door failed CLOSED: no snapshot was emitted (identical surface
    // to the non-participant case), the socket is STILL connected, and the rejection
    // recorder is EMPTY — the rejected probe never reached process-level machinery.
    expect(sawSnapshot).toBeNull();
    expect(client.connected).toBe(true);
    expect(escapedRejections).toEqual([]);

    client.disconnect();
  });

  it("(2) PRESENCE FAILURE — a rejected listRoomIdsForUser degrades to a log line on connect and disconnect, nothing escapes", async () => {
    mockedIsParticipant.mockResolvedValue(true); // default again — this case never joins
    mockedListRoomIdsForUser.mockRejectedValue(new Error("neon down"));

    // The connect path fires the 0→1 broadcastPresence (void'd) — its rejection must
    // be contained inside the function's try/catch, not reach the process.
    const client = ioc(`http://localhost:${port}`, {
      forceNew: true,
      extraHeaders: {
        cookie: `${ACCESS_COOKIE}=${await mintAccessCookie(userId)}`,
      },
    });
    await waitForConnect(client);

    // The disconnect path fires the 1→0 broadcastPresence (void'd) — contained too.
    client.disconnect();
    await new Promise((resolve) => setTimeout(resolve, silenceWindowMs));

    // Both void'd fan-outs rejected; NEITHER escaped — the recorder stays empty and
    // the io/server teardown below completes cleanly.
    expect(escapedRejections).toEqual([]);
  });
});
