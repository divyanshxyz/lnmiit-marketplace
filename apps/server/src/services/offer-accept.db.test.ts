import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { offerMessageSchema } from "@lnm/shared";
import { prisma } from "../lib/prisma";
import * as chatService from "./chat.service";

// The producer seam is stubbed (the 02-03 isolation contract): the 05-05 notify hooks
// fan postMessage/offers out through the shared "mail" queue, whose real instance
// belongs to mail.worker.test.ts — a live worker there consumes every pending job.
vi.mock("../workers/queues", () => ({
  mailQueue: { add: vi.fn().mockResolvedValue(undefined) },
}));
import * as offerService from "./offer.service";

// The offer-accept DB race suite (CHAT-03, 05-02) — the Wave-0 gap from the research
// validation map: the Phase 4 CI-concurrency pattern (listing-transitions.db.test.ts's
// Promise.allSettled idiom) applied to offers, over the REAL Neon dev branch. Six
// executable proofs: two concurrent accepts serialize on the offer row's WHERE to
// exactly one winner / one 409 loser (the LIST-06 offer analogue), the supersede race
// leaves exactly one PENDING offer per room via the partial unique index, the D-02
// auto-decline and D-03 system notes land in the SAME transaction story as the
// rollback case that inserts ZERO notes, the post-accept D-04 gate names the current
// status while messaging keeps flowing, and a resolved offer rejects decline.
// Isolation: the rate-limit seam is stubbed (the real window is offer.service.test.ts's
// proof) so Neon is this file's ONE real external service (the one-real-service-per-file
// rule; the Cloudinary destroy seam is irrelevant here — no destroys in this path).
vi.mock("../api/middleware/rateLimit", () => ({
  limitOtpSend: vi.fn().mockResolvedValue(undefined),
  limitOtpVerify: vi.fn().mockResolvedValue(undefined),
  limitListingCreate: vi.fn().mockResolvedValue(undefined),
  limitUploadSign: vi.fn().mockResolvedValue(undefined),
  limitRelist: vi.fn().mockResolvedValue(undefined),
  limitChatMessage: vi.fn().mockResolvedValue(undefined),
  limitOffer: vi.fn().mockResolvedValue(undefined),
}));

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const sellerEmail = `offer-race-seller-${suffix}@lnmiit.ac.in`;
const buyerAEmail = `offer-race-buyerA-${suffix}@lnmiit.ac.in`;
const buyerBEmail = `offer-race-buyerB-${suffix}@lnmiit.ac.in`;
let sellerId: string;
let buyerAId: string;
let buyerBId: string;

interface ListingRow {
  id: string;
}
interface RoomRow {
  id: string;
}

async function createListing(name: string): Promise<ListingRow> {
  return prisma.listing.create({
    data: {
      sellerId: sellerId!,
      slug: `offer-race-${name}-${suffix}`,
      title: `Offer race ${name} listing`,
      description: `Created by offer-accept.db.test.ts (${name})`,
      category: "MISC",
      price: 750_000,
      condition: "GOOD",
      hostel: "BH2",
    },
    select: { id: true },
  });
}

async function createRoom(
  listingId: string,
  buyerId: string,
): Promise<RoomRow> {
  return prisma.chatRoom.create({
    data: { listingId, buyerId, sellerId: sellerId! },
    select: { id: true },
  });
}

/** Seed a live PENDING offer through the REAL service and return its card payload. */
async function seedOffer(buyerId: string, roomId: string, amount = 650_000) {
  return offerMessageSchema.parse(
    await offerService.makeOffer(buyerId, roomId, amount),
  );
}

async function readOfferStatus(id: string): Promise<string> {
  const row = await prisma.offer.findUnique({
    where: { id },
    select: { status: true },
  });
  expect(row).not.toBeNull();
  return row!.status;
}

let dblListing: ListingRow;
let dblRoom: RoomRow;
let supListing: ListingRow;
let supRoom: RoomRow;
let decListing: ListingRow;
let decRoomA: RoomRow;
let decRoomB: RoomRow;
let rbListing: ListingRow;
let rbRoom: RoomRow;
let gateListing: ListingRow;
let gateRoom: RoomRow;
let conListing: ListingRow;
let conRoom: RoomRow;

beforeAll(async () => {
  const users = await Promise.all(
    [
      ["seller", sellerEmail],
      ["buyerA", buyerAEmail],
      ["buyerB", buyerBEmail],
    ].map(async ([, email]) =>
      prisma.user.create({ data: { email }, select: { id: true } }),
    ),
  );
  [sellerId, buyerAId, buyerBId] = users.map((u) => u.id);
  dblListing = await createListing("dbl-accept");
  supListing = await createListing("supersede");
  decListing = await createListing("autodecline");
  rbListing = await createListing("rollback");
  gateListing = await createListing("gate");
  conListing = await createListing("conflict");
  dblRoom = await createRoom(dblListing.id, buyerAId!);
  supRoom = await createRoom(supListing.id, buyerAId!);
  decRoomA = await createRoom(decListing.id, buyerAId!);
  decRoomB = await createRoom(decListing.id, buyerBId!);
  rbRoom = await createRoom(rbListing.id, buyerAId!);
  gateRoom = await createRoom(gateListing.id, buyerAId!);
  conRoom = await createRoom(conListing.id, buyerAId!);
});

afterAll(async () => {
  // Child-first guarded cleanup (CR-01): rooms cascade messages/offers; the
  // ChatRoom→Listing FK is RESTRICT so rooms go before listings. A failed beforeAll
  // must never wipe the shared Neon dev branch.
  if (sellerId) {
    await prisma.chatRoom.deleteMany({ where: { listing: { sellerId } } });
    await prisma.listing.deleteMany({ where: { sellerId } });
  }
  const userIds = [sellerId, buyerAId, buyerBId].filter(
    (id) => typeof id === "string",
  );
  if (userIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await prisma.$disconnect();
});

describe("two concurrent accepts on one pending offer (LIST-06 offer analogue)", () => {
  it("produces exactly ONE winner and one 409 CONFLICT loser — offer ACCEPTED once, listing RESERVED stamped", async () => {
    const offer = await seedOffer(buyerAId!, dblRoom!.id);
    const preBound = new Date(Date.now() - 1);
    const results = await Promise.allSettled([
      offerService.acceptOffer(sellerId!, dblRoom!.id, offer.offer.id),
      offerService.acceptOffer(sellerId!, dblRoom!.id, offer.offer.id),
    ]);
    const fulfilled = results.filter(
      (r): r is PromiseFulfilledResult<{ ok: true }> =>
        r.status === "fulfilled",
    );
    const rejected = results.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toMatchObject({
      status: 409,
      code: "CONFLICT",
    });
    // The DB shows the offer ACCEPTED exactly once and the listing RESERVED with the
    // winner's statusChangedAt stamp — no double-apply, no half-apply.
    expect(await readOfferStatus(offer.offer.id)).toBe("ACCEPTED");
    const listing = await prisma.listing.findUnique({
      where: { id: dblListing!.id },
      select: { status: true, statusChangedAt: true },
    });
    expect(listing!.status).toBe("RESERVED");
    expect(listing!.statusChangedAt!.getTime()).toBeGreaterThanOrEqual(
      preBound.getTime(),
    );
  });
});

describe("supersede race on one room (D-07 partial unique index)", () => {
  it("leaves exactly ONE PENDING offer under two concurrent makeOffer calls — the loser 409s via P2002", async () => {
    // Seed the live offer the racers will both try to supersede — their supersede
    // UPDATEs contend on this row's lock, so the loser's UPDATE matches 0 rows and
    // its INSERT collides with the winner's fresh PENDING row on the index.
    await seedOffer(buyerAId!, supRoom!.id, 600_000);
    const results = await Promise.allSettled([
      offerService.makeOffer(buyerAId!, supRoom!.id, 610_000),
      offerService.makeOffer(sellerId!, supRoom!.id, 620_000),
    ]);
    const fulfilled = results.filter(
      (
        r,
      ): r is PromiseFulfilledResult<
        Awaited<ReturnType<typeof offerService.makeOffer>>
      > => r.status === "fulfilled",
    );
    const rejected = results.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    // THE D-07 invariant: exactly one live offer in the room, whatever the interleave.
    const live = await prisma.offer.findMany({
      where: { roomId: supRoom!.id, status: "PENDING" },
      select: { id: true, authorId: true, amount: true },
    });
    expect(live).toHaveLength(1);
    expect(rejected[0]!.reason).toMatchObject({
      status: 409,
      code: "CONFLICT",
    });
    // The survivor's author matches the fulfilled call's card.
    expect(fulfilled).toHaveLength(1);
    const winnerCard = offerMessageSchema.parse(fulfilled[0]!.value);
    expect(winnerCard.offer.id).toBe(live[0]!.id);
    expect(live[0]!.authorId).toBe(winnerCard.offer.authorId);
    expect([buyerAId, sellerId]).toContain(live[0]!.authorId);
  });
});

describe("auto-decline + system notes in the SAME transaction story (D-02/D-03)", () => {
  it("accepting buyer A's offer declines buyer B's live offer and system-notes B's room", async () => {
    const offerA = await seedOffer(buyerAId!, decRoomA!.id, 640_000);
    await seedOffer(buyerBId!, decRoomB!.id, 660_000);
    const before = await prisma.chatRoom.findUnique({
      where: { id: decRoomB!.id },
      select: { lastActivityAt: true },
    });
    await expect(
      offerService.acceptOffer(sellerId!, decRoomA!.id, offerA.offer.id),
    ).resolves.toEqual({ ok: true });
    // B's live offer reads DECLINED in the DB (same transaction as the accept).
    const bOffers = await prisma.offer.findMany({
      where: { roomId: decRoomB!.id },
      select: { status: true },
    });
    expect(bOffers).toHaveLength(1);
    expect(bOffers[0]!.status).toBe("DECLINED");
    // B's room carries exactly ONE sender-less system note with the D-03 literal.
    const notes = await prisma.message.findMany({
      where: { roomId: decRoomB!.id, kind: "SYSTEM" },
      select: { senderId: true, body: true },
    });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      senderId: null,
      body: "This item is now reserved",
    });
    // Pitfall 10: the note stamped B's room hub clock.
    const after = await prisma.chatRoom.findUnique({
      where: { id: decRoomB!.id },
      select: { lastActivityAt: true },
    });
    expect(after!.lastActivityAt.getTime()).toBeGreaterThanOrEqual(
      before!.lastActivityAt.getTime(),
    );
  });

  it("the rollback case inserts ZERO system notes — D-03 atomicity", async () => {
    const offer = await seedOffer(buyerAId!, rbRoom!.id, 630_000);
    const flipped = await prisma.listing.updateMany({
      where: { id: rbListing!.id, status: "AVAILABLE" },
      data: { status: "RESERVED" },
    });
    expect(flipped.count).toBe(1);
    // The listing WHERE matches 0 rows → the tx throws AFTER the offer flip — the
    // whole unit must roll back (offer PENDING, no notes anywhere on the listing).
    await expect(
      offerService.acceptOffer(sellerId!, rbRoom!.id, offer.offer.id),
    ).rejects.toMatchObject({ status: 409, code: "CONFLICT" });
    expect(await readOfferStatus(offer.offer.id)).toBe("PENDING");
    expect(
      await prisma.message.count({
        where: { room: { listingId: rbListing!.id }, kind: "SYSTEM" },
      }),
    ).toBe(0);
  });
});

describe("post-accept offer gate (D-04) and resolved-offer decline conflict", () => {
  it("makeOffer 409s naming the RESERVED status in ANY room on the listing while messaging keeps flowing", async () => {
    const offer = await seedOffer(buyerAId!, gateRoom!.id, 620_000);
    await expect(
      offerService.acceptOffer(sellerId!, gateRoom!.id, offer.offer.id),
    ).resolves.toEqual({ ok: true });
    const error = await offerService
      .makeOffer(buyerAId!, gateRoom!.id, 625_000)
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 409, code: "CONFLICT" });
    expect((error as Error).message).toBe(
      "That didn't go through — the listing is currently reserved.",
    );
    expect(await prisma.offer.count({ where: { roomId: gateRoom!.id } })).toBe(
      1,
    ); // only the accepted offer — the gated one never landed
    // The always-usable rule: history and messaging in the same room keep flowing.
    const message = await chatService.postMessage(
      buyerAId!,
      gateRoom!.id,
      "pickup coordinates?",
    );
    expect(message.kind).toBe("TEXT");
  });

  it("declineOffer on an already-accepted offer answers 409 (status no longer PENDING)", async () => {
    const offer = await seedOffer(buyerAId!, conRoom!.id, 610_000);
    await expect(
      offerService.acceptOffer(sellerId!, conRoom!.id, offer.offer.id),
    ).resolves.toEqual({ ok: true });
    await expect(
      offerService.declineOffer(sellerId!, conRoom!.id, offer.offer.id),
    ).rejects.toMatchObject({ status: 409, code: "CONFLICT" });
    expect(await readOfferStatus(offer.offer.id)).toBe("ACCEPTED");
  });
});
