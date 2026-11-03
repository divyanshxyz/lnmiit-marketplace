import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { chatMessageJobSchema } from "../workers/mail.types";
import { mailQueue } from "../workers/queues";
import { prisma } from "../lib/prisma";
import * as presence from "../sockets/presence";
import * as chatRepo from "../repositories/chat.repo";
import * as chatService from "./chat.service";

// The offline-notify suite (CHAT-05, D-13/D-14/D-15, 05-05) — the first-then-quiet
// state machine over the REAL Neon dev branch, driven through the REAL postMessage
// path (the hook wiring is part of the proof). The D-14 offline definition is the REAL
// presence module driven directly: addSocket simulates a live socket (online),
// resetForTests wipes the Map between cases (offline). The producer seam is stubbed at
// the module boundary per the 02-03 isolation contract — the real shared "mail" queue
// belongs to mail.worker.test.ts (a worker there consumes EVERY pending job), and the
// teaser templates themselves are THAT suite's byte-tested proof. Isolation idioms:
// otp.service.test.ts (seam stub) + favorites.db.test.ts (unique suffix, guarded
// child-first cleanup — a failed beforeAll must never wipe the shared dev branch).
vi.mock("../workers/queues", () => ({
  mailQueue: { add: vi.fn().mockResolvedValue(undefined) },
}));

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const sellerEmail = `notify-seller-${suffix}@lnmiit.ac.in`;
const buyerEmail = `notify-buyer-${suffix}@lnmiit.ac.in`;
let sellerId: string;
let buyerId: string;
let roomMain: { id: string }; // buyer × main listing — the first-then-quiet machine
let roomOnline: { id: string }; // buyer × second listing — the D-14 online skip
let roomStudent: { id: string }; // seller → buyer direction — the "Student" fallback

beforeAll(async () => {
  const users = await Promise.all(
    [
      // The buyer carries a display name (the teaser's senderName interpolates it);
      // the seller's displayName stays null — the generic "Student" fallback case.
      { email: buyerEmail, displayName: `Notifier ${suffix}` },
      { email: sellerEmail, displayName: null },
    ].map((data) => prisma.user.create({ data, select: { id: true } })),
  );
  [buyerId, sellerId] = users.map((u) => u.id);
  const [mainListing, onlineListing, studentListing] = await Promise.all([
    prisma.listing.create({
      data: {
        sellerId: sellerId!,
        slug: `notify-main-${suffix}`,
        title: "Notify main listing",
        description: `Created by chat-notify.test.ts (main)`,
        category: "MISC",
        price: 300_000,
        condition: "GOOD",
        hostel: "GH",
      },
      select: { id: true },
    }),
    prisma.listing.create({
      data: {
        sellerId: sellerId!,
        slug: `notify-online-${suffix}`,
        title: "Notify online listing",
        description: `Created by chat-notify.test.ts (online)`,
        category: "MISC",
        price: 300_000,
        condition: "GOOD",
        hostel: "GH",
      },
      select: { id: true },
    }),
    prisma.listing.create({
      data: {
        sellerId: buyerId!,
        slug: `notify-student-${suffix}`,
        title: "Notify student listing",
        description: `Created by chat-notify.test.ts (student)`,
        category: "MISC",
        price: 300_000,
        condition: "GOOD",
        hostel: "GH",
      },
      select: { id: true },
    }),
  ]);
  roomMain = await chatService.createOrReturnRoom(buyerId!, mainListing.id);
  roomOnline = await chatService.createOrReturnRoom(buyerId!, onlineListing.id);
  // The seller opens a room on the BUYER's listing — the seller-replies direction.
  roomStudent = await chatService.createOrReturnRoom(
    sellerId!,
    studentListing.id,
  );
});

beforeEach(() => {
  presence.resetForTests(); // every case starts with BOTH participants offline
  vi.mocked(mailQueue.add).mockClear();
});

afterAll(async () => {
  // Child-first guarded cleanup (CR-01 discipline): rooms cascade messages/offers;
  // the ChatRoom→Listing FK is RESTRICT so rooms go before listings.
  await prisma.chatRoom.deleteMany({
    where: { OR: [{ sellerId: sellerId! }, { sellerId: buyerId! }] },
  });
  await prisma.listing.deleteMany({
    where: { OR: [{ sellerId: sellerId! }, { sellerId: buyerId! }] },
  });
  await prisma.user.deleteMany({
    where: { id: { in: [sellerId, buyerId].filter(Boolean) } },
  });
  presence.resetForTests();
  await prisma.$disconnect();
});

describe("D-13/D-14 — the first-then-quiet state machine (postMessage hook)", () => {
  it("the first offline message enqueues exactly one teaser job and stamps the recipient's notifiedAt", async () => {
    await chatService.postMessage(buyerId!, roomMain!.id, "first offline ping");

    expect(mailQueue.add).toHaveBeenCalledTimes(1);
    const [name, payload] = vi.mocked(mailQueue.add).mock.calls[0]!;
    expect(name).toBe("chat");
    // Envelope hygiene (T-05-14): the address is the recipient's User row email —
    // resolved server-side; the notify input carried no address at all.
    expect(payload).toEqual({
      kind: "chat-message",
      to: sellerEmail,
      senderName: `Notifier ${suffix}`,
      listingTitle: "Notify main listing",
      roomId: roomMain!.id,
    });
    // Teaser-only (D-15): the recorded payload parses through the chat-message job
    // schema, carries NO body-like key, and the strict schema rejects an attempted leak.
    expect(chatMessageJobSchema.parse(payload)).toMatchObject({
      kind: "chat-message",
    });
    expect(Object.keys(payload as object).sort()).toEqual(
      ["kind", "to", "senderName", "listingTitle", "roomId"].sort(),
    );
    expect(() =>
      chatMessageJobSchema.parse({
        ...(payload as object),
        text: "leak attempt",
      }),
    ).toThrow();

    const room = await prisma.chatRoom.findUnique({
      where: { id: roomMain!.id },
      select: { sellerNotifiedAt: true, buyerNotifiedAt: true },
    });
    expect(room!.sellerNotifiedAt).not.toBeNull();
    expect(room!.buyerNotifiedAt).toBeNull();
  });

  it("a second offline message in the same room stays quiet (suppression holds)", async () => {
    await chatService.postMessage(buyerId!, roomMain!.id, "second ping");
    expect(mailQueue.add).not.toHaveBeenCalled();
  });

  it("markSeen re-arms suppression — the next offline message enqueues again", async () => {
    const before = await prisma.chatRoom.findUnique({
      where: { id: roomMain!.id },
      select: { sellerNotifiedAt: true },
    });
    // The visit happens strictly AFTER the notify stamp (the > comparison is the
    // re-arm rule; the sleep keeps the two DB stamps from landing in one millisecond).
    await new Promise((resolve) => setTimeout(resolve, 15));
    await chatService.markSeen(sellerId!, roomMain!.id);

    await chatService.postMessage(
      buyerId!,
      roomMain!.id,
      "third ping after visit",
    );
    expect(mailQueue.add).toHaveBeenCalledTimes(1);
    const after = await prisma.chatRoom.findUnique({
      where: { id: roomMain!.id },
      select: { sellerNotifiedAt: true },
    });
    expect(after!.sellerNotifiedAt!.getTime()).toBeGreaterThan(
      before!.sellerNotifiedAt!.getTime(),
    );
  });

  it("an online recipient is never enqueued nor stamped (D-14 presence-Map hit)", async () => {
    presence.addSocket(sellerId!, "test-socket"); // the seller HAS a live socket

    await chatService.postMessage(
      buyerId!,
      roomOnline!.id,
      "while seller is online",
    );
    expect(mailQueue.add).not.toHaveBeenCalled();
    const room = await prisma.chatRoom.findUnique({
      where: { id: roomOnline!.id },
      select: { sellerNotifiedAt: true },
    });
    expect(room!.sellerNotifiedAt).toBeNull();

    presence.removeSocket(sellerId!, "test-socket");
  });

  it("a sender with no displayName falls back to the generic Student identity (D-15)", async () => {
    await chatService.postMessage(sellerId!, roomStudent!.id, "seller replies");

    expect(mailQueue.add).toHaveBeenCalledTimes(1);
    const [, payload] = vi.mocked(mailQueue.add).mock.calls[0]!;
    expect(payload).toMatchObject({ to: buyerEmail, senderName: "Student" });
  });
});

// WR-03 (05-11 gap closure): the suppression must be a conditional compare-and-swap
// that GATES the enqueue — not a read-then-write sequence. The repo-level cases pin the
// CAS's WHERE shape sequentially (quiet holds, markSeen re-arms); the service-level
// race case drives TWO simultaneous maybeNotifyOffline calls through Promise.allSettled
// on the REAL Neon dev branch (the offer-accept.db.test.ts idiom): the second UPDATE
// blocks on the row lock and re-evaluates the WHERE against the committed row, so
// exactly one caller wins the right to email.
describe("WR-03 — the suppression CAS gates the enqueue (05-11)", () => {
  let listingCas: { id: string }; // sequential CAS semantics
  let roomCas: { id: string };
  let listingRace: { id: string }; // the concurrency proof
  let roomRace: { id: string };

  beforeAll(async () => {
    const [casListing, raceListing] = await Promise.all([
      prisma.listing.create({
        data: {
          sellerId: sellerId!,
          slug: `notify-cas-${suffix}`,
          title: "Notify CAS listing",
          description: `Created by chat-notify.test.ts (cas)`,
          category: "MISC",
          price: 300_000,
          condition: "GOOD",
          hostel: "GH",
        },
        select: { id: true },
      }),
      prisma.listing.create({
        data: {
          sellerId: sellerId!,
          slug: `notify-race-${suffix}`,
          title: "Notify race listing",
          description: `Created by chat-notify.test.ts (race)`,
          category: "MISC",
          price: 300_000,
          condition: "GOOD",
          hostel: "GH",
        },
        select: { id: true },
      }),
    ]);
    listingCas = casListing;
    listingRace = raceListing;
    roomCas = await prisma.chatRoom.create({
      data: {
        listingId: listingCas!.id,
        buyerId: buyerId!,
        sellerId: sellerId!,
      },
      select: { id: true },
    });
    roomRace = await prisma.chatRoom.create({
      data: {
        listingId: listingRace!.id,
        buyerId: buyerId!,
        sellerId: sellerId!,
      },
      select: { id: true },
    });
  });

  it("CAS semantics (sequential): a quiet room's first claim wins (1) and an immediate second claim returns 0 — quiet holds", async () => {
    const first = await chatRepo.claimNotification(
      roomCas!.id,
      "seller",
      new Date(),
    );
    expect(first).toBe(1);
    const second = await chatRepo.claimNotification(
      roomCas!.id,
      "seller",
      new Date(),
    );
    expect(second).toBe(0);
  });

  it("markSeen re-arms the CAS — the next claim wins again after a visit (the D-13 re-arm survives the CAS)", async () => {
    // The visit must land strictly AFTER the claim's stamp (the > comparison; the
    // sleep keeps the two DB stamps out of one millisecond — the 05-05 idiom).
    await new Promise((resolve) => setTimeout(resolve, 15));
    await chatService.markSeen(sellerId!, roomCas!.id);
    const again = await chatRepo.claimNotification(
      roomCas!.id,
      "seller",
      new Date(),
    );
    expect(again).toBe(1);
  });

  it("two concurrent away-events enqueue EXACTLY one teaser and stamp the seller's notifiedAt once (the WR-03 race, real Neon)", async () => {
    const job = {
      kind: "chat-message" as const,
      senderName: `Race sender ${suffix}`,
      listingTitle: "Notify race listing",
      roomId: roomRace!.id,
    };
    const results = await Promise.allSettled([
      chatService.maybeNotifyOffline(roomRace!.id, sellerId!, job),
      chatService.maybeNotifyOffline(roomRace!.id, sellerId!, job),
    ]);
    // Both callers resolve — losing the race is a silent no-op, never an error.
    for (const result of results) {
      expect(result.status).toBe("fulfilled");
    }
    // THE WR-03 invariant: exactly one winner — one teaser job, one stamp.
    expect(mailQueue.add).toHaveBeenCalledTimes(1);
    const room = await prisma.chatRoom.findUnique({
      where: { id: roomRace!.id },
      select: { sellerNotifiedAt: true },
    });
    expect(room!.sellerNotifiedAt).not.toBeNull();
  });
});

// WR-02 (05-11 gap closure): the post-commit notify path is BEST-EFFORT — a Redis/mail
// outage must degrade to a log line, never fail a committed write. The rejection rides
// the SAME producer-seam stub the whole suite uses (mockRejectedValueOnce self-restores
// to the default resolved behavior); the suppression CAS keeps its won claim (a failed
// enqueue after a win holds quiet until the next visit — the accepted trade), and the
// committed message must come back to the wire as success with its row persisted.
describe("WR-02 — a mail outage can never fail a committed write (05-11)", () => {
  beforeEach(() => {
    presence.resetForTests();
    vi.mocked(mailQueue.add).mockClear();
  });

  it("mailQueue.add rejects once → postMessage still RESOLVES and the message row is persisted (no throw reaches the route)", async () => {
    // Re-arm the roomMain seller (quiet since the state-machine cases) so the notify
    // path actually RUNS — the CAS must win before the rejecting queue is reached.
    await new Promise((resolve) => setTimeout(resolve, 15));
    await chatService.markSeen(sellerId!, roomMain!.id);

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(mailQueue.add).mockRejectedValueOnce(new Error("redis down"));
    await expect(
      chatService.postMessage(buyerId!, roomMain!.id, "notify outage ping"),
    ).resolves.toBeDefined();
    errorSpy.mockRestore();

    const stored = await prisma.message.findFirst({
      where: { roomId: roomMain!.id, body: "notify outage ping" },
      select: { id: true, kind: true },
    });
    expect(stored).not.toBeNull();
    expect(stored!.kind).toBe("TEXT");
  });
});
