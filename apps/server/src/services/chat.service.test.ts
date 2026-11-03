import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { chatCursorSchema, messageSchema } from "@lnm/shared";
import { AppError } from "../api/middleware/appError";
import { limitChatMessage } from "../api/middleware/rateLimit";
import { prisma } from "../lib/prisma";
import * as chatService from "../services/chat.service";

// The producer seam is stubbed (the 02-03 isolation contract): postMessage now fans
// the D-13 offline email through the shared "mail" queue, whose real instance belongs
// to mail.worker.test.ts — a live worker there consumes every pending job.
vi.mock("../workers/queues", () => ({
  mailQueue: { add: vi.fn().mockResolvedValue(undefined) },
}));

// The chat service suite (CHAT-01/02, 05-01) — the executable proof of the data-plane
// semantics against the REAL Neon dev branch and the REAL Upstash fixed window: the
// create-or-return identity, both D-04 409s (own listing, non-AVAILABLE), the
// existing-rooms-stay-usable truth (messaging in a RESERVED-listing room succeeds),
// the message cap exhaustion, the 30/page keyset history, the markSeen column
// targeting, and the D-10 hub read with its Pitfall-10 last event. Idioms copied from
// the 02-03 otp.service precedent (real windows per-call with unique fixture keys) and
// favorites.db.test.ts (unique suffix, GUARDED child-first cleanup — a failed beforeAll
// must never wipe the shared dev branch).
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const sellerEmail = `chat-svc-seller-${suffix}@lnmiit.ac.in`;
const buyer1Email = `chat-svc-buyer1-${suffix}@lnmiit.ac.in`;
const buyer2Email = `chat-svc-buyer2-${suffix}@lnmiit.ac.in`;
const buyer3Email = `chat-svc-buyer3-${suffix}@lnmiit.ac.in`;
const spammerEmail = `chat-svc-spammer-${suffix}@lnmiit.ac.in`;
let sellerId: string;
let buyer1Id: string;
let buyer2Id: string;
let buyer3Id: string;
let spammerId: string;

let availListing: { id: string };
let reservedListing: { id: string };
let secondListing: { id: string };
let roomA: { id: string }; // buyer1 × availListing (created via the service)
let roomB: { id: string }; // buyer2 × secondListing (created via the service)

async function createListing(
  name: string,
  overrides: { status?: "AVAILABLE" | "RESERVED" } = {},
): Promise<{ id: string }> {
  return prisma.listing.create({
    data: {
      sellerId: sellerId!,
      slug: `${name}-${suffix}`,
      title: `${name} listing`,
      description: `Created by chat.service.test.ts (${name})`,
      category: "MISC",
      price: 250_000,
      condition: "GOOD",
      hostel: "GH",
      status: overrides.status ?? "AVAILABLE",
      images: {
        create: [{ publicId: `listings/chat-${name}-${suffix}`, sortOrder: 0 }],
      },
    },
    select: { id: true },
  });
}

beforeAll(async () => {
  const users = await Promise.all(
    [
      ["seller", sellerEmail],
      ["buyer1", buyer1Email],
      ["buyer2", buyer2Email],
      ["buyer3", buyer3Email],
      ["spammer", spammerEmail],
    ].map(async ([, email]) =>
      prisma.user.create({ data: { email }, select: { id: true } }),
    ),
  );
  [sellerId, buyer1Id, buyer2Id, buyer3Id, spammerId] = users.map((u) => u.id);
  availListing = await createListing("avail");
  reservedListing = await createListing("reserved", { status: "RESERVED" });
  secondListing = await createListing("second");

  // The two rooms every later case rides (create-or-return on AVAILABLE listings).
  roomA = await chatService.createOrReturnRoom(buyer1Id!, availListing!.id);
  roomB = await chatService.createOrReturnRoom(buyer2Id!, secondListing!.id);
});

afterAll(async () => {
  // Child-first guarded cleanup (favorites.db.test.ts CR-01 discipline): rooms cascade
  // their messages/offers; the listing FK is RESTRICT so rooms go before listings.
  if (sellerId) {
    await prisma.chatRoom.deleteMany({
      where: { listing: { sellerId } },
    });
    await prisma.listing.deleteMany({ where: { sellerId } });
  }
  const userIds = [sellerId, buyer1Id, buyer2Id, buyer3Id, spammerId].filter(
    (id) => typeof id === "string",
  );
  if (userIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await prisma.$disconnect();
});

describe("CHAT-01 — create-or-return room", () => {
  it("returns the SAME room id on a second call (the @@unique pair collapsed, not duplicated)", async () => {
    const first = await chatService.createOrReturnRoom(
      buyer1Id!,
      availListing!.id,
    );
    expect(first.id).toBe(roomA!.id);
    const room = await prisma.chatRoom.findUnique({
      where: { id: roomA!.id },
      select: { buyerId: true, sellerId: true, listingId: true },
    });
    expect(room).toMatchObject({
      buyerId: buyer1Id,
      sellerId: sellerId,
      listingId: availListing!.id,
    });
    expect(
      await prisma.chatRoom.count({
        where: { listingId: availListing!.id, buyerId: buyer1Id! },
      }),
    ).toBe(1);
  });

  it("answers 409 CONFLICT with the exact copy when the seller tries to chat on their own listing", async () => {
    const error = await chatService
      .createOrReturnRoom(sellerId!, availListing!.id)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 409, code: "CONFLICT" });
    expect((error as AppError).message).toBe(
      "You can't chat on your own listing.",
    );
  });

  it("answers 409 CONFLICT naming the CURRENT status for a RESERVED listing (D-04)", async () => {
    const error = await chatService
      .createOrReturnRoom(buyer1Id!, reservedListing!.id)
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 409, code: "CONFLICT" });
    // conflictMessage(listing.status) — the message names the current status verbatim.
    expect((error as AppError).message).toBe(
      "That didn't go through — the listing is currently reserved.",
    );
  });
});

// CR-01 regression suite (05-08 gap closure): the existing-room lookup must resolve
// BEFORE the D-04 status gate — a buyer whose room already exists on a listing that
// later went RESERVED/SOLD re-enters the SAME room from POST /api/chats (200), while
// the roomless-buyer 409 above keeps pinning the NEW-room gate. Fresh listing via the
// createListing helper (availListing/secondListing are status-pinned by later
// describes); buyer3 is the file's roomless-outsider fixture, so the describe
// restores that state in afterAll for the D-10 hub-empty assertion downstream.
describe("CHAT-01 CR-01 — existing-room re-entry at every listing status (D-04)", () => {
  let cr01Listing: { id: string };
  let cr01Room: { id: string };

  beforeAll(async () => {
    cr01Listing = await createListing("cr01");
    cr01Room = await chatService.createOrReturnRoom(buyer3Id!, cr01Listing!.id);
  });

  afterAll(async () => {
    // Restore buyer3's roomless-outsider fixture state (the listing itself rides
    // the file's seller-scoped delete — rooms before listings, FK RESTRICT).
    if (cr01Listing?.id) {
      await prisma.chatRoom.deleteMany({
        where: { listingId: cr01Listing.id },
      });
    }
  });

  it("returns the SAME room id for a buyer whose room already exists on a now-RESERVED listing", async () => {
    const flipped = await prisma.listing.updateMany({
      where: { id: cr01Listing!.id, status: "AVAILABLE" },
      data: { status: "RESERVED" },
    });
    expect(flipped.count).toBe(1);
    // D-04: existing rooms are ALWAYS returnable — 200 semantics, no AppError.
    const reEntered = await chatService.createOrReturnRoom(
      buyer3Id!,
      cr01Listing!.id,
    );
    expect(reEntered.id).toBe(cr01Room!.id);
    expect(
      await prisma.chatRoom.count({
        where: { listingId: cr01Listing!.id, buyerId: buyer3Id! },
      }),
    ).toBe(1);
  });

  it("returns the SAME room id again after the listing flips to SOLD, and the pair still holds exactly one room", async () => {
    const flipped = await prisma.listing.updateMany({
      where: { id: cr01Listing!.id, status: "RESERVED" },
      data: { status: "SOLD" },
    });
    expect(flipped.count).toBe(1);
    const reEntered = await chatService.createOrReturnRoom(
      buyer3Id!,
      cr01Listing!.id,
    );
    expect(reEntered.id).toBe(cr01Room!.id);
    // Create-or-return, never duplicate: both re-calls collapsed onto one room.
    expect(
      await prisma.chatRoom.count({
        where: { listingId: cr01Listing!.id, buyerId: buyer3Id! },
      }),
    ).toBe(1);
  });
});

describe("CHAT-02 — postMessage (REST-first persist → emit seam)", () => {
  it("persists the message, stamps lastActivityAt in the same transaction, and returns a messageSchema-valid payload", async () => {
    // D-04 one step either side: flip the listing RESERVED AFTER the room exists —
    // the gate blocks NEW rooms (case above) but NOT messaging in an existing room.
    const flipped = await prisma.listing.updateMany({
      where: { id: availListing!.id, status: "AVAILABLE" },
      data: { status: "RESERVED" },
    });
    expect(flipped.count).toBe(1);

    const before = await prisma.chatRoom.findUnique({
      where: { id: roomA!.id },
      select: { lastActivityAt: true },
    });
    const postBound = new Date(Date.now() - 1);
    const payload = await chatService.postMessage(
      buyer1Id!,
      roomA!.id,
      "pickup after 5pm?",
    );

    // The payload IS server truth and contract-valid (the route re-parses the union).
    const parsed = messageSchema.parse(payload);
    expect(parsed.kind).toBe("TEXT");
    if (parsed.kind === "TEXT") {
      expect(parsed.body).toBe("pickup after 5pm?");
      expect(parsed.senderId).toBe(buyer1Id);
      expect(parsed.offer).toBeNull();
    }

    // Persisted + the hub clock stamped in the SAME transaction (Pitfall 10).
    const stored = await prisma.message.findUnique({
      where: { id: payload.id },
      select: { kind: true, body: true, senderId: true, roomId: true },
    });
    expect(stored).toMatchObject({
      kind: "TEXT",
      body: "pickup after 5pm?",
      senderId: buyer1Id,
      roomId: roomA!.id,
    });
    const after = await prisma.chatRoom.findUnique({
      where: { id: roomA!.id },
      select: { lastActivityAt: true },
    });
    // The stamp rode the SAME transaction: the room's clock advanced to at least the
    // post-write bound (never left at the pre-message value).
    expect(after!.lastActivityAt.getTime()).toBeGreaterThanOrEqual(
      before!.lastActivityAt.getTime(),
    );
    expect(after!.lastActivityAt.getTime()).toBeGreaterThanOrEqual(
      postBound.getTime(),
    );
  });
});

describe("CHAT-02 — the message spam cap (real fixed window, unique fixture key)", () => {
  it("exhausts CHAT_MSG_CAP on the 31st call within the 5-minute window → 429 RATE_LIMITED", async () => {
    // 30 resolved sends (the default cap) against the unique fixture user's window.
    for (let i = 0; i < 30; i += 1) {
      await expect(limitChatMessage(spammerId!)).resolves.toBeUndefined();
    }
    const error = await limitChatMessage(spammerId!).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect((error as AppError).message).toBe(
      "You're sending messages too quickly. Try again in a moment.",
    );
  });
});

describe("CHAT-02 — keyset history", () => {
  it("pages 30 newest-first with nextCursor set, then the last page with nextCursor null", async () => {
    // 35 seeded messages with staggered createdAt — deterministic keyset order
    // (msg-34 is newest). Seeded via prisma directly: bulk fixtures never burn the
    // per-user message window.
    const base = Date.now() - 60_000;
    await prisma.message.createMany({
      data: Array.from({ length: 35 }, (_, i) => ({
        roomId: roomB!.id,
        senderId: buyer2Id!,
        kind: "TEXT",
        body: `msg-${i}`,
        createdAt: new Date(base + i * 1000),
      })),
    });

    const page1 = await chatService.listMessages(buyer2Id!, roomB!.id, null);
    expect(page1.messages).toHaveLength(30);
    expect(page1.nextCursor).not.toBeNull();
    expect(page1.messages[0]).toMatchObject({ kind: "TEXT", body: "msg-34" });
    expect(page1.messages[29]).toMatchObject({ body: "msg-5" });

    // The encoded token round-trips through the shared cursor schema (the encode →
    // decode loop the route performs on every page fetch).
    const token = page1.nextCursor;
    if (token === null) {
      throw new Error("expected a next cursor after a full page");
    }
    const page2 = await chatService.listMessages(
      buyer2Id!,
      roomB!.id,
      chatCursorSchema.parse(token),
    );
    expect(page2.messages).toHaveLength(5);
    expect(page2.nextCursor).toBeNull();
    expect(page2.messages[0]).toMatchObject({ body: "msg-4" });
    expect(page2.messages[4]).toMatchObject({ body: "msg-0" });
  });
});

describe("D-13 — markSeen re-arm", () => {
  it("stamps ONLY the caller's lastSeenAt column", async () => {
    await chatService.markSeen(buyer2Id!, roomB!.id);
    const afterBuyer = await prisma.chatRoom.findUnique({
      where: { id: roomB!.id },
      select: {
        buyerLastSeenAt: true,
        sellerLastSeenAt: true,
        buyerNotifiedAt: true,
        sellerNotifiedAt: true,
      },
    });
    expect(afterBuyer!.buyerLastSeenAt).not.toBeNull();
    expect(afterBuyer!.sellerLastSeenAt).toBeNull();
    // The notified columns are 05-05's concern — untouched by the re-arm endpoint.
    expect(afterBuyer!.buyerNotifiedAt).toBeNull();
    expect(afterBuyer!.sellerNotifiedAt).toBeNull();

    const buyerSeenAt = afterBuyer!.buyerLastSeenAt;
    await chatService.markSeen(sellerId!, roomB!.id);
    const afterSeller = await prisma.chatRoom.findUnique({
      where: { id: roomB!.id },
      select: { buyerLastSeenAt: true, sellerLastSeenAt: true },
    });
    expect(afterSeller!.sellerLastSeenAt).not.toBeNull();
    expect(afterSeller!.buyerLastSeenAt).toEqual(buyerSeenAt); // the buyer's stamp untouched
  });
});

describe("D-10 — the hub read", () => {
  it("orders rooms most-recent-activity-first and the last event reflects the newly posted message (Pitfall 10)", async () => {
    // A fresh event in each room; roomA's clock is then forced EARLIER so the
    // ordering assertion is deterministic (same-ms ties would otherwise race).
    await chatService.postMessage(buyer1Id!, roomA!.id, "hub-latest-a");
    await chatService.postMessage(buyer2Id!, roomB!.id, "hub-latest-b");
    await prisma.chatRoom.update({
      where: { id: roomA!.id },
      data: { lastActivityAt: new Date(Date.now() - 5_000) },
    });

    const sellerHub = await chatService.listHubRooms(sellerId!);
    const roomIds = sellerHub.rooms.map((room) => room.id);
    expect(roomIds).toContain(roomA!.id);
    expect(roomIds).toContain(roomB!.id);
    expect(roomIds.indexOf(roomB!.id)).toBeLessThan(roomIds.indexOf(roomA!.id));
    const roomBRow = sellerHub.rooms.find((room) => room.id === roomB!.id);
    expect(roomBRow).toMatchObject({
      listing: { slug: `second-${suffix}`, status: "AVAILABLE" },
      counterpart: { id: buyer2Id },
    });
    expect(roomBRow!.lastEvent).toMatchObject({
      kind: "TEXT",
      body: "hub-latest-b",
    });
    expect(roomBRow!.lastEvent!.createdAt).not.toBeNull();
  });

  it("excludes a non-participant entirely and never leaks the other pair's room", async () => {
    const buyer1Hub = await chatService.listHubRooms(buyer1Id!);
    expect(buyer1Hub.rooms.map((room) => room.id)).toContain(roomA!.id);
    expect(buyer1Hub.rooms.map((room) => room.id)).not.toContain(roomB!.id);
    const outsiderHub = await chatService.listHubRooms(buyer3Id!);
    expect(outsiderHub.rooms).toEqual([]);
  });
});

describe("room 404 parity (T-05-01)", () => {
  it("a foreign user's room id answers the same 404 NOT_FOUND on detail, history, and seen", async () => {
    for (const call of [
      () => chatService.getRoomDetail(buyer3Id!, roomA!.id),
      () => chatService.listMessages(buyer3Id!, roomA!.id, null),
      () => chatService.markSeen(buyer3Id!, roomA!.id),
    ]) {
      await expect(call()).rejects.toMatchObject({
        status: 404,
        code: "NOT_FOUND",
      });
    }
  });
});
