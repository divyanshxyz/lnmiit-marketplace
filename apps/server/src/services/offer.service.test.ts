import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { ZodError } from "zod";
import {
  SYSTEM_NOTE_RESERVED,
  offerAmountSchema,
  offerMessageSchema,
} from "@lnm/shared";
import { AppError } from "../api/middleware/appError";
import { limitOffer } from "../api/middleware/rateLimit";
import { prisma } from "../lib/prisma";
import * as presence from "../sockets/presence";
import type { MailJob } from "../workers/mail.types";
import { mailQueue } from "../workers/queues";
import * as offerService from "./offer.service";

// The producer seam is stubbed (the 02-03 isolation contract): the 05-05 D-16 hooks
// fan offer events out through the shared "mail" queue, whose real instance belongs
// to mail.worker.test.ts — a live worker there consumes every pending job. Template
// rendering is THAT suite's byte-tested proof; THIS suite asserts the hook wiring.
vi.mock("../workers/queues", () => ({
  mailQueue: { add: vi.fn().mockResolvedValue(undefined) },
}));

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
const buyer4Email = `offer-svc-buyer4-${suffix}@lnmiit.ac.in`;
const spammerEmail = `offer-svc-spammer-${suffix}@lnmiit.ac.in`;
let sellerId: string;
let buyer1Id: string;
let buyer2Id: string;
let buyer3Id: string;
let buyer4Id: string;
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
// D-16 fixtures (05-05): fresh rooms with clean suppression columns — the notify hooks
// of the suites above stamp their own rooms, and first-then-quiet is per-room state.
let listingK: ListingRow;
let roomK: RoomRow; // buyer3 — received
let listingL: ListingRow;
let roomL: RoomRow; // buyer1 — countered (seller answers buyer1's live offer)
let listingM: ListingRow;
let roomM1: RoomRow; // buyer1 — the accepted room
let roomM2: RoomRow; // buyer2 — the auto-declined room
let listingN: ListingRow;
let roomN: RoomRow; // buyer1 — the D-14 online skip
let listingO: ListingRow;
let roomO: RoomRow; // buyer2 — declined (recipient decline)

beforeAll(async () => {
  const users = await Promise.all(
    [
      ["seller", sellerEmail],
      ["buyer1", buyer1Email],
      ["buyer2", buyer2Email],
      ["buyer3", buyer3Email],
      ["buyer4", buyer4Email],
      ["spammer", spammerEmail],
    ].map(async ([, email]) =>
      prisma.user.create({ data: { email }, select: { id: true } }),
    ),
  );
  [sellerId, buyer1Id, buyer2Id, buyer3Id, buyer4Id, spammerId] = users.map(
    (u) => u.id,
  );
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
  listingK = await createListing("k");
  listingL = await createListing("l");
  listingM = await createListing("m");
  listingN = await createListing("n");
  listingO = await createListing("o");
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
  roomK = await createRoom(listingK.id, buyer3Id!);
  roomL = await createRoom(listingL.id, buyer1Id!);
  roomM1 = await createRoom(listingM.id, buyer1Id!);
  roomM2 = await createRoom(listingM.id, buyer2Id!);
  roomN = await createRoom(listingN.id, buyer1Id!);
  roomO = await createRoom(listingO.id, buyer2Id!);
});

afterAll(async () => {
  // Child-first guarded cleanup (CR-01 discipline): rooms cascade their messages and
  // offers; the ChatRoom→Listing FK is RESTRICT so rooms go before listings — a failed
  // beforeAll must never wipe the shared Neon dev branch.
  if (sellerId) {
    await prisma.chatRoom.deleteMany({ where: { listing: { sellerId } } });
    await prisma.listing.deleteMany({ where: { sellerId } });
  }
  const userIds = [
    sellerId,
    buyer1Id,
    buyer2Id,
    buyer3Id,
    buyer4Id,
    spammerId,
  ].filter((id) => typeof id === "string");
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

describe("D-16 — offer-event offline notifications (05-05)", () => {
  /** The chat-offer-resolved variant of a recorded mail job. */
  type ResolvedJob = Extract<MailJob, { kind: "chat-offer-resolved" }>;
  const isResolved = (job: MailJob): job is ResolvedJob =>
    job.kind === "chat-offer-resolved";

  beforeEach(() => {
    presence.resetForTests(); // every case starts with every participant offline
    vi.mocked(mailQueue.add).mockClear();
  });

  it("offline seller + buyer offer → exactly one chat-offer add with the DB email and the Student fallback", async () => {
    const payload = offerMessageSchema.parse(
      await offerService.makeOffer(buyer3Id!, roomK!.id, 460_000),
    );
    expect(payload.kind).toBe("OFFER");
    expect(mailQueue.add).toHaveBeenCalledTimes(1);
    const [name, job] = vi.mocked(mailQueue.add).mock.calls[0]!;
    expect(name).toBe("chat");
    // Envelope hygiene (T-05-14): the address is the recipient's User row email;
    // sender identity is the generic Student (buyer3 has no displayName, D-15).
    expect(job).toEqual({
      kind: "chat-offer",
      to: sellerEmail,
      senderName: "Student",
      amount: 460_000,
      listingTitle: "Offer k listing",
      roomId: roomK!.id,
    });
    const room = await prisma.chatRoom.findUnique({
      where: { id: roomK!.id },
      select: { sellerNotifiedAt: true, buyerNotifiedAt: true },
    });
    expect(room!.sellerNotifiedAt).not.toBeNull();
    expect(room!.buyerNotifiedAt).toBeNull();
  });

  it("seller counters an offline buyer → ONE countered add, never a received+countered pair", async () => {
    await offerService.makeOffer(buyer1Id!, roomL!.id, 450_000); // received → seller
    await offerService.makeOffer(sellerId!, roomL!.id, 420_000); // answered buyer1's live offer

    const calls = vi.mocked(mailQueue.add).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0]![1]).toMatchObject({
      kind: "chat-offer",
      to: sellerEmail,
      amount: 450_000,
    });
    expect(calls[1]![1]).toMatchObject({
      kind: "chat-offer-resolved",
      outcome: "countered",
      to: buyer1Email,
      amount: 420_000, // the NEW offer's amount (D-16)
      roomId: roomL!.id,
    });
    // The single-email rule: buyer1 received NO received-variant duplicate.
    expect(calls.filter(([, job]) => job.to === buyer1Email)).toHaveLength(1);
  });

  it("accept emails the winner AND each auto-declined buyer through their own room's state", async () => {
    const winnerOffer = offerMessageSchema.parse(
      await offerService.makeOffer(buyer1Id!, roomM1!.id, 470_000),
    );
    const loserOffer = offerMessageSchema.parse(
      await offerService.makeOffer(buyer2Id!, roomM2!.id, 480_000),
    );
    await expect(
      offerService.acceptOffer(sellerId!, roomM1!.id, winnerOffer.offer.id),
    ).resolves.toEqual({ ok: true });

    const jobs = vi.mocked(mailQueue.add).mock.calls.map(([, job]) => job);
    const accepted = jobs
      .filter(isResolved)
      .find((job) => job.outcome === "accepted");
    expect(accepted).toMatchObject({
      to: buyer1Email,
      amount: 470_000,
      roomId: roomM1!.id,
    });
    const declined = jobs
      .filter(isResolved)
      .find((job) => job.outcome === "declined");
    // The D-02 auto-decline rides the LOSER's own room and the LOSER's own amount.
    expect(declined).toMatchObject({
      to: buyer2Email,
      amount: 480_000,
      roomId: roomM2!.id,
    });
    expect(loserOffer.kind).toBe("OFFER");
  });

  it("online recipients are skipped (D-14) — no add, no stamp", async () => {
    presence.addSocket(sellerId!, "test-socket"); // the seller HAS a live socket

    await offerService.makeOffer(buyer1Id!, roomN!.id, 455_000);
    expect(mailQueue.add).not.toHaveBeenCalled();
    const room = await prisma.chatRoom.findUnique({
      where: { id: roomN!.id },
      select: { sellerNotifiedAt: true },
    });
    expect(room!.sellerNotifiedAt).toBeNull();

    presence.removeSocket(sellerId!, "test-socket");
  });

  it("a declined offer emails its author with the decliner's identity and the offer's own amount", async () => {
    const offer = offerMessageSchema.parse(
      await offerService.makeOffer(buyer2Id!, roomO!.id, 465_000),
    );
    await expect(
      offerService.declineOffer(sellerId!, roomO!.id, offer.offer.id),
    ).resolves.toEqual({ ok: true });

    const jobs = vi.mocked(mailQueue.add).mock.calls.map(([, job]) => job);
    // makeOffer's received email + declineOffer's declined email — one resolved job.
    expect(jobs.filter(isResolved)).toHaveLength(1);
    expect(jobs.find(isResolved)).toMatchObject({
      outcome: "declined",
      to: buyer2Email,
      amount: 465_000,
      roomId: roomO!.id,
    });
  });
});

// WR-02 (05-11 gap closure): the offer path's post-commit notify is BEST-EFFORT — a
// Redis/mail outage must never fail a committed offer (the retry ring cannot duplicate
// a persisted offer, the wire never reports a lost accept). Fresh buyer4 + fresh room
// with clean suppression columns AND a clean real rate-limit window (buyer1 has spent
// the 10-offer cap by this point in the file) so the notify path actually RUNS and
// reaches the rejecting queue.
describe("WR-02 — a mail outage can never fail a committed offer (05-11)", () => {
  let listingP: ListingRow;
  let roomP: RoomRow; // buyer4 — the containment case

  beforeAll(async () => {
    listingP = await createListing("p");
    roomP = await createRoom(listingP!.id, buyer4Id!);
  });

  beforeEach(() => {
    presence.resetForTests();
    vi.mocked(mailQueue.add).mockClear();
  });

  it("mailQueue.add rejects once → makeOffer still RESOLVES with an offerMessageSchema-valid payload and the OFFER row persists", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(mailQueue.add).mockRejectedValueOnce(new Error("redis down"));
    const payload = await offerService
      .makeOffer(buyer4Id!, roomP!.id, 445_000)
      .then((p) => offerMessageSchema.parse(p));
    errorSpy.mockRestore();
    expect(payload.kind).toBe("OFFER");
    if (payload.kind === "OFFER") {
      expect(payload.offer.amount).toBe(445_000);
      expect(payload.offer.status).toBe("PENDING");
    }
    const stored = await prisma.message.findFirst({
      where: { roomId: roomP!.id, kind: "OFFER" },
      select: { offerId: true },
    });
    expect(stored).not.toBeNull();
    expect(await liveOfferCount(roomP!.id)).toBe(1);
  });
});
