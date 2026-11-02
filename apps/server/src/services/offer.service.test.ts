import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import {
  SYSTEM_NOTE_RESERVED,
  offerAmountSchema,
  offerMessageSchema,
} from "@lnm/shared";
import { AppError } from "../api/middleware/appError";
import { limitOffer } from "../api/middleware/rateLimit";
import { prisma } from "../lib/prisma";
import * as offerService from "./offer.service";

// The offer service suite (CHAT-03, 05-02) — the executable spec of the offer engine
// against the REAL Neon dev branch: the D-07 supersede semantics (SUPERSEDED vs
// COUNTERED by author identity, exactly one live offer per room readable after every
// operation), the D-01/D-02/D-03 accept transaction's four effects (offer ACCEPTED +
// listing RESERVED stamped + competing offers DECLINED + sender-less system notes),
// the self-accept prohibition and the raced-accept whole-tx rollback, recipient-only
// decline with the recoverable re-offer, the D-04 AVAILABLE gate on new offers, the
// D-08 negotiable-flag independence, the 99/100/int4 paise boundary quartet, and the
// REAL per-user offer window (unique fixture keys — the 05-01 service-suite precedent).
// The emitter seam stays a no-op here (io unwired); emit ordering is 05-03's proof.
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const sellerEmail = `offer-svc-seller-${suffix}@lnmiit.ac.in`;
const buyer1Email = `offer-svc-buyer1-${suffix}@lnmiit.ac.in`;
const buyer2Email = `offer-svc-buyer2-${suffix}@lnmiit.ac.in`;
const buyer3Email = `offer-svc-buyer3-${suffix}@lnmiit.ac.in`;
const spammerEmail = `offer-svc-spammer-${suffix}@lnmiit.ac.in`;
let sellerId: string;
let buyer1Id: string;
let buyer2Id: string;
let buyer3Id: string;
let spammerId: string;

interface ListingRow {
  id: string;
}
interface RoomRow {
  id: string;
}

async function createListing(
  name: string,
  overrides: { status?: "AVAILABLE" | "RESERVED"; negotiable?: boolean } = {},
): Promise<ListingRow> {
  return prisma.listing.create({
    data: {
      sellerId: sellerId!,
      slug: `offer-${name}-${suffix}`,
      title: `Offer ${name} listing`,
      description: `Created by offer.service.test.ts (${name})`,
      category: "MISC",
      price: 500_000,
      condition: "GOOD",
      hostel: "GH",
      status: overrides.status ?? "AVAILABLE",
      negotiable: overrides.negotiable ?? true,
    },
    select: { id: true },
  });
}

/** Direct-prisma room fixture — rooms are not status-gated (D-04 rooms-stay-intact). */
async function createRoom(
  listingId: string,
  buyerId: string,
): Promise<RoomRow> {
  return prisma.chatRoom.create({
    data: { listingId, buyerId, sellerId: sellerId! },
    select: { id: true },
  });
}

async function liveOfferCount(roomId: string): Promise<number> {
  return prisma.offer.count({ where: { roomId, status: "PENDING" } });
}

async function readOffer(id: string) {
  const row = await prisma.offer.findUnique({
    where: { id },
    select: { status: true, amount: true, authorId: true, roomId: true },
  });
  expect(row).not.toBeNull();
  return row!;
}

let listingA: ListingRow;
let roomA: RoomRow; // buyer1 — makeOffer + own re-offer (SUPERSEDED)
let listingB: ListingRow;
let roomB: RoomRow; // buyer2 — negotiable:false (D-08) + seller counter (COUNTERED)
let listingC: ListingRow;
let roomC: RoomRow; // buyer3 — the counter-counter loop (D-06)
let listingD: ListingRow;
let roomD: RoomRow; // buyer1 — D-04 gate (listing seeded RESERVED)
let listingE: ListingRow;
let roomE: RoomRow; // buyer1 — accept happy path (D-01)
let listingE2: ListingRow;
let roomE2: RoomRow; // buyer1 — sequential double accept
let listingF: ListingRow;
let roomF1: RoomRow; // buyer1 — the accepted room
let roomF2: RoomRow; // buyer2 — the auto-declined + system-noted room (D-02/D-03)
let listingG: ListingRow;
let roomG: RoomRow; // buyer1 — self-accept prohibition
let listingH: ListingRow;
let roomH: RoomRow; // buyer1 — raced accept (listing flipped mid-flight)
let listingI: ListingRow;
let roomI: RoomRow; // buyer3 — decline (recipient-only, recoverable)
let listingJ: ListingRow;
let roomJ: RoomRow; // buyer2 — the ₹1 boundary amount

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
  listingA = await createListing("a");
  listingB = await createListing("b", { negotiable: false });
  listingC = await createListing("c");
  listingD = await createListing("d", { status: "RESERVED" });
  listingE = await createListing("e");
  listingE2 = await createListing("e2");
  listingF = await createListing("f");
  listingG = await createListing("g");
  listingH = await createListing("h");
  listingI = await createListing("i");
  listingJ = await createListing("j");
  roomA = await createRoom(listingA.id, buyer1Id!);
  roomB = await createRoom(listingB.id, buyer2Id!);
  roomC = await createRoom(listingC.id, buyer3Id!);
  roomD = await createRoom(listingD.id, buyer1Id!);
  roomE = await createRoom(listingE.id, buyer1Id!);
  roomE2 = await createRoom(listingE2.id, buyer1Id!);
  roomF1 = await createRoom(listingF.id, buyer1Id!);
  roomF2 = await createRoom(listingF.id, buyer2Id!);
  roomG = await createRoom(listingG.id, buyer1Id!);
  roomH = await createRoom(listingH.id, buyer1Id!);
  roomI = await createRoom(listingI.id, buyer3Id!);
  roomJ = await createRoom(listingJ.id, buyer2Id!);
});

afterAll(async () => {
  // Child-first guarded cleanup (CR-01 discipline): rooms cascade their messages and
  // offers; the ChatRoom→Listing FK is RESTRICT so rooms go before listings — a failed
  // beforeAll must never wipe the shared Neon dev branch.
  if (sellerId) {
    await prisma.chatRoom.deleteMany({ where: { listing: { sellerId } } });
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

describe("CHAT-03 makeOffer (D-05/D-07/D-08)", () => {
  it("creates one PENDING offer and one OFFER message and returns an offerMessageSchema-valid payload", async () => {
    const payload = await offerService.makeOffer(buyer1Id!, roomA!.id, 500_000);
    const parsed = offerMessageSchema.parse(payload);
    expect(parsed.kind).toBe("OFFER");
    if (parsed.kind === "OFFER") {
      expect(parsed.senderId).toBe(buyer1Id);
      expect(parsed.body).toBeNull();
      expect(parsed.offer.amount).toBe(500_000);
      expect(parsed.offer.status).toBe("PENDING");
      expect(parsed.offer.authorId).toBe(buyer1Id);
      expect(parsed.offer.roomId).toBe(roomA!.id);
    }
    const stored = await prisma.message.findFirst({
      where: { roomId: roomA!.id, kind: "OFFER" },
      select: { offerId: true, senderId: true, body: true },
    });
    expect(stored).toMatchObject({ senderId: buyer1Id, body: null });
    expect(stored!.offerId).toBeTruthy();
    expect(await liveOfferCount(roomA!.id)).toBe(1);
  });

  it("own re-offer supersedes the old offer to SUPERSEDED with exactly one PENDING left (D-07)", async () => {
    const oldOffer = await prisma.offer.findFirst({
      where: { roomId: roomA!.id, status: "PENDING" },
      select: { id: true },
    });
    const payload = offerMessageSchema.parse(
      await offerService.makeOffer(buyer1Id!, roomA!.id, 450_000),
    );
    expect(payload.kind).toBe("OFFER");
    if (payload.kind === "OFFER") {
      expect(payload.offer.status).toBe("PENDING");
    }
    expect((await readOffer(oldOffer!.id)).status).toBe("SUPERSEDED");
    expect(await liveOfferCount(roomA!.id)).toBe(1);
  });

  it("a seller counter marks the buyer's live offer COUNTERED on a negotiable:false listing (D-05/D-08)", async () => {
    const buyerOffer = offerMessageSchema.parse(
      await offerService.makeOffer(buyer2Id!, roomB!.id, 480_000),
    );
    const counter = offerMessageSchema.parse(
      await offerService.makeOffer(sellerId!, roomB!.id, 400_000),
    );
    expect(buyerOffer.kind).toBe("OFFER");
    expect(counter.kind).toBe("OFFER");
    // D-08: BOTH offers landed on a negotiable:false listing — the flag never gates.
    expect((await readOffer(buyerOffer.offer.id)).status).toBe("COUNTERED");
    expect((await readOffer(counter.offer.id)).status).toBe("PENDING");
    expect((await readOffer(counter.offer.id)).authorId).toBe(sellerId);
    expect(await liveOfferCount(roomB!.id)).toBe(1);
  });

  it("the counter-counter loop leaves exactly one PENDING offer (D-06)", async () => {
    const first = offerMessageSchema.parse(
      await offerService.makeOffer(buyer3Id!, roomC!.id, 500_000),
    );
    const counter = offerMessageSchema.parse(
      await offerService.makeOffer(sellerId!, roomC!.id, 420_000),
    );
    const counterBack = offerMessageSchema.parse(
      await offerService.makeOffer(buyer3Id!, roomC!.id, 450_000),
    );
    expect((await readOffer(first.offer.id)).status).toBe("COUNTERED");
    expect((await readOffer(counter.offer.id)).status).toBe("COUNTERED");
    expect(counterBack.offer.status).toBe("PENDING");
    expect(await liveOfferCount(roomC!.id)).toBe(1);
  });

  it("makeOffer on a non-AVAILABLE listing answers 409 naming the current status (D-04)", async () => {
    const error = await offerService
      .makeOffer(buyer1Id!, roomD!.id, 100_000)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 409, code: "CONFLICT" });
    expect((error as AppError).message).toBe(
      "That didn't go through — the listing is currently reserved.",
    );
    expect(await prisma.offer.count({ where: { roomId: roomD!.id } })).toBe(0);
  });

  it("makeOffer answers 404 for a non-participant (T-05-01 parity)", async () => {
    await expect(
      offerService.makeOffer(buyer1Id!, roomB!.id, 100_000),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
  });
});

describe("CHAT-03 acceptOffer (the D-01/D-02/D-03 transaction)", () => {
  it("flips the offer ACCEPTED and the listing RESERVED with statusChangedAt stamped (D-01)", async () => {
    const offer = offerMessageSchema.parse(
      await offerService.makeOffer(buyer1Id!, roomE!.id, 460_000),
    );
    const preBound = new Date(Date.now() - 1);
    const result = await offerService.acceptOffer(
      sellerId!,
      roomE!.id,
      offer.offer.id,
    );
    expect(result).toEqual({ ok: true });
    expect((await readOffer(offer.offer.id)).status).toBe("ACCEPTED");
    const listing = await prisma.listing.findUnique({
      where: { id: listingE!.id },
      select: { status: true, statusChangedAt: true },
    });
    expect(listing!.status).toBe("RESERVED");
    expect(listing!.statusChangedAt!.getTime()).toBeGreaterThanOrEqual(
      preBound.getTime(),
    );
  });

  it("auto-declines the listing's other pending offers and system-notes their rooms (D-02/D-03)", async () => {
    const offerA = offerMessageSchema.parse(
      await offerService.makeOffer(buyer1Id!, roomF1!.id, 470_000),
    );
    const offerB = offerMessageSchema.parse(
      await offerService.makeOffer(buyer2Id!, roomF2!.id, 480_000),
    );
    const before = await prisma.chatRoom.findUnique({
      where: { id: roomF2!.id },
      select: { lastActivityAt: true },
    });
    const result = await offerService.acceptOffer(
      sellerId!,
      roomF1!.id,
      offerA.offer.id,
    );
    expect(result).toEqual({ ok: true });
    expect((await readOffer(offerA.offer.id)).status).toBe("ACCEPTED");
    expect((await readOffer(offerB.offer.id)).status).toBe("DECLINED");
    // D-03: exactly ONE sender-less system note in the competing buyer's room.
    const notes = await prisma.message.findMany({
      where: { roomId: roomF2!.id, kind: "SYSTEM" },
    });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      senderId: null,
      body: SYSTEM_NOTE_RESERVED,
    });
    // Pitfall 10: the note stamped the touched room's hub clock.
    const after = await prisma.chatRoom.findUnique({
      where: { id: roomF2!.id },
      select: { lastActivityAt: true },
    });
    expect(after!.lastActivityAt.getTime()).toBeGreaterThanOrEqual(
      before!.lastActivityAt.getTime(),
    );
    // The accepting room itself carries no system note.
    expect(
      await prisma.message.count({
        where: { roomId: roomF1!.id, kind: "SYSTEM" },
      }),
    ).toBe(0);
  });

  it("the author's self-accept answers 409 and the offer stays PENDING", async () => {
    const offer = offerMessageSchema.parse(
      await offerService.makeOffer(buyer1Id!, roomG!.id, 450_000),
    );
    const error = await offerService
      .acceptOffer(buyer1Id!, roomG!.id, offer.offer.id)
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 409, code: "CONFLICT" });
    expect((error as AppError).message).toBe(
      "That didn't go through — the offer or listing just changed.",
    );
    expect((await readOffer(offer.offer.id)).status).toBe("PENDING");
    expect(
      (await prisma.listing.findUnique({
        where: { id: listingG!.id },
        select: { status: true },
      }))!.status,
    ).toBe("AVAILABLE");
  });

  it("a raced accept (listing no longer AVAILABLE) rolls the whole tx back — offer stays PENDING, zero notes", async () => {
    const offer = offerMessageSchema.parse(
      await offerService.makeOffer(buyer1Id!, roomH!.id, 440_000),
    );
    const flipped = await prisma.listing.updateMany({
      where: { id: listingH!.id, status: "AVAILABLE" },
      data: { status: "RESERVED" },
    });
    expect(flipped.count).toBe(1);
    const error = await offerService
      .acceptOffer(sellerId!, roomH!.id, offer.offer.id)
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 409, code: "CONFLICT" });
    expect((error as AppError).message).toBe(
      "That didn't go through — the listing is currently reserved.",
    );
    expect((await readOffer(offer.offer.id)).status).toBe("PENDING");
    expect(
      await prisma.message.count({
        where: { room: { listingId: listingH!.id }, kind: "SYSTEM" },
      }),
    ).toBe(0);
  });

  it("a second accept after resolution answers 409", async () => {
    const offer = offerMessageSchema.parse(
      await offerService.makeOffer(buyer1Id!, roomE2!.id, 430_000),
    );
    await expect(
      offerService.acceptOffer(sellerId!, roomE2!.id, offer.offer.id),
    ).resolves.toEqual({ ok: true });
    await expect(
      offerService.acceptOffer(sellerId!, roomE2!.id, offer.offer.id),
    ).rejects.toMatchObject({ status: 409, code: "CONFLICT" });
  });

  it("accept answers 404 for a non-participant", async () => {
    await expect(
      offerService.acceptOffer(buyer2Id!, roomE!.id, "no-such-offer"),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
  });
});

describe("CHAT-03 declineOffer (recipient-only)", () => {
  it("the author's decline attempt answers 409 and the offer stays PENDING", async () => {
    const offer = offerMessageSchema.parse(
      await offerService.makeOffer(buyer3Id!, roomI!.id, 420_000),
    );
    await expect(
      offerService.declineOffer(buyer3Id!, roomI!.id, offer.offer.id),
    ).rejects.toMatchObject({ status: 409, code: "CONFLICT" });
    expect((await readOffer(offer.offer.id)).status).toBe("PENDING");
  });

  it("the recipient's decline flips the offer DECLINED and the author may re-offer (recoverable, D-06)", async () => {
    const pending = await prisma.offer.findFirst({
      where: { roomId: roomI!.id, status: "PENDING" },
      select: { id: true },
    });
    await expect(
      offerService.declineOffer(sellerId!, roomI!.id, pending!.id),
    ).resolves.toEqual({ ok: true });
    expect((await readOffer(pending!.id)).status).toBe("DECLINED");
    const reoffer = offerMessageSchema.parse(
      await offerService.makeOffer(buyer3Id!, roomI!.id, 410_000),
    );
    expect(reoffer.offer.status).toBe("PENDING");
    expect(await liveOfferCount(roomI!.id)).toBe(1);
  });
});

describe("CHAT-03 offer amount bounds (shared edge)", () => {
  it("accepts the 100-paise boundary through the service; 99 and int4+1 reject at the shared schema", async () => {
    const payload = offerMessageSchema.parse(
      await offerService.makeOffer(buyer2Id!, roomJ!.id, 100),
    );
    expect(payload.offer.amount).toBe(100);
    expect(() => offerAmountSchema.parse(99)).toThrow(ZodError);
    expect(() => offerAmountSchema.parse(2_147_483_600)).not.toThrow();
    expect(() => offerAmountSchema.parse(2_147_483_601)).toThrow(ZodError);
  });
});

describe("CHAT-03 the offer spam cap (real fixed window, unique fixture key)", () => {
  it("exhausts OFFER_CAP on the 11th call within the 1-hour window with the UI-SPEC 429 copy", async () => {
    for (let i = 0; i < 10; i += 1) {
      await expect(limitOffer(spammerId!)).resolves.toBeUndefined();
    }
    const error = await limitOffer(spammerId!).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect((error as AppError).message).toBe(
      "You're sending offers too quickly. Try again in a moment.",
    );
  });
});
