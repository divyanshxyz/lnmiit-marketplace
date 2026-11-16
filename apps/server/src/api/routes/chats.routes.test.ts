import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  chatRoomDetailSchema,
  chatRoomsResponseSchema,
  errorResponseSchema,
  listingDetailSchema,
  messageSchema,
  messagesPageSchema,
  offerMessageSchema,
  roomCreatedResponseSchema,
} from "@lnm/shared";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import type { OtpJob } from "../../workers/mail.types";
import { mailQueue } from "../../workers/queues";

// Route-level CHAT-01/02 tests (05-01) over real HTTP (supertest) with real OTP
// sessions — the listings.routes.test.ts idiom. The isolation seams (02-03 contract):
// the producer seam (the real shared "mail" queue belongs to the worker suite) and the
// rateLimit seam (route tests share one loopback identity; the 429 path is exercised
// by the SERVICE suite against a real window). The factory carries EVERY limiter the
// transitive createApp() imports touch — a missing named export fails the mock at load.
vi.mock("../../workers/queues", () => ({
  mailQueue: { add: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("../../api/middleware/rateLimit", () => ({
  limitOtpSend: vi.fn().mockResolvedValue(undefined),
  limitOtpVerify: vi.fn().mockResolvedValue(undefined),
  limitListingCreate: vi.fn().mockResolvedValue(undefined),
  limitUploadSign: vi.fn().mockResolvedValue(undefined),
  limitRelist: vi.fn().mockResolvedValue(undefined),
  limitChatMessage: vi.fn().mockResolvedValue(undefined),
  limitOffer: vi.fn().mockResolvedValue(undefined),
}));

const app = createApp();

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const sellerEmail = `chats-route-seller-${suffix}@lnmiit.ac.in`;
const buyerEmail = `chats-route-buyer-${suffix}@lnmiit.ac.in`;
const foreignEmail = `chats-route-foreign-${suffix}@lnmiit.ac.in`;
const usedEmails = [sellerEmail, buyerEmail, foreignEmail];
let sellerId: string;
let buyerId: string;
let listingId: string;
let roomId: string;
let offerId: string; // the buyer's first offer card (created by the CHAT-03 describe)

const cookieCache = new Map<string, string>();

/** Sign the email in via the real OTP flow and return the cookie header line. */
async function signIn(asEmail: string): Promise<string> {
  const cached = cookieCache.get(asEmail);
  if (cached) return cached;
  await request(app).post("/api/auth/request-otp").send({ email: asEmail });
  const code = vi
    .mocked(mailQueue.add)
    .mock.calls.findLast(
      (call): call is [string, OtpJob] =>
        call[1].to === asEmail && call[1].kind === "otp",
    )?.[1].code;
  if (!code) throw new Error(`no enqueued OTP for ${asEmail}`);
  const res = await request(app)
    .post("/api/auth/verify-otp")
    .send({ email: asEmail, code });
  expect(res.status).toBe(200);
  const cookies = res.headers["set-cookie"];
  const cookie = Array.isArray(cookies)
    ? cookies.map((c) => c.split(";")[0]).join("; ")
    : cookies;
  cookieCache.set(asEmail, cookie);
  return cookie;
}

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
  const listing = await prisma.listing.create({
    data: {
      sellerId,
      slug: `chats-route-${suffix}`,
      title: "Chats route test listing",
      description: "Seeded by chats.routes.test.ts",
      category: "MISC",
      price: 90_000,
      condition: "GOOD",
      hostel: "GH",
      images: {
        create: [{ publicId: `listings/chats-route-${suffix}`, sortOrder: 0 }],
      },
    },
    select: { id: true },
  });
  listingId = listing.id;
});

afterAll(async () => {
  // SellerId-guarded child-first cleanup: rooms cascade their messages/offers; the
  // ChatRoom→Listing FK is RESTRICT so rooms go first (a failed beforeAll must never
  // wipe the shared Neon dev branch).
  if (!sellerId && !buyerId) return;
  await prisma.chatRoom.deleteMany({
    where: { listing: { sellerId } },
  });
  await prisma.listing.deleteMany({ where: { sellerId } });
  await prisma.otpCode.deleteMany({ where: { email: { in: usedEmails } } });
  await prisma.refreshToken.deleteMany({
    where: { user: { email: { in: usedEmails } } },
  });
  await prisma.user.deleteMany({ where: { email: { in: usedEmails } } });
  await prisma.$disconnect();
});

describe("POST /api/chats — create-or-return (CHAT-01/D-10)", () => {
  it("answers 401 UNAUTHORIZED without a session (requireAuth)", async () => {
    const res = await request(app)
      .post("/api/chats")
      .send({ listingId: "whatever" });
    expect(res.status).toBe(401);
    expect(errorResponseSchema.parse(res.body).error.code).toBe("UNAUTHORIZED");
  });

  it("creates a room then returns the SAME id on the second POST", async () => {
    const cookie = await signIn(buyerEmail);
    const first = await request(app)
      .post("/api/chats")
      .set("Cookie", cookie)
      .send({ listingId });
    expect(first.status).toBe(200);
    const created = roomCreatedResponseSchema.parse(first.body);
    expect(created.id).toBeTruthy();

    const second = await request(app)
      .post("/api/chats")
      .set("Cookie", cookie)
      .send({ listingId });
    expect(second.status).toBe(200);
    expect(roomCreatedResponseSchema.parse(second.body).id).toBe(created.id);
    roomId = created.id;
  });

  it("answers 422 through the shared error contract for a body without listingId", async () => {
    const cookie = await signIn(buyerEmail);
    const res = await request(app)
      .post("/api/chats")
      .set("Cookie", cookie)
      .send({});
    expect(res.status).toBe(422);
    expect(errorResponseSchema.parse(res.body).error.code).toBe(
      "VALIDATION_ERROR",
    );
  });
});

describe("room reads — participant-only with 404 parity (T-05-01)", () => {
  it("answers the SAME 404 NOT_FOUND for a foreign room id on GET room, GET messages, and POST seen", async () => {
    const cookie = await signIn(foreignEmail);
    for (const doRequest of [
      () => request(app).get(`/api/chats/${roomId}`).set("Cookie", cookie),
      () =>
        request(app).get(`/api/chats/${roomId}/messages`).set("Cookie", cookie),
      () =>
        request(app).post(`/api/chats/${roomId}/seen`).set("Cookie", cookie),
    ]) {
      const res = await doRequest();
      expect(res.status).toBe(404);
      expect(errorResponseSchema.parse(res.body).error.code).toBe("NOT_FOUND");
    }
  });

  it("serves the room detail (role + listing summary + counterpart) to the buyer", async () => {
    const cookie = await signIn(buyerEmail);
    const res = await request(app)
      .get(`/api/chats/${roomId}`)
      .set("Cookie", cookie);
    expect(res.status).toBe(200);
    const detail = chatRoomDetailSchema.parse(res.body);
    expect(detail.id).toBe(roomId);
    expect(detail.myRole).toBe("buyer");
    expect(detail.listing.slug).toBe(`chats-route-${suffix}`);
    expect(detail.counterpart.id).toBe(sellerId);
  });

  it("lists the room in the buyer's hub (D-10 preview shape)", async () => {
    const cookie = await signIn(buyerEmail);
    const res = await request(app).get("/api/chats").set("Cookie", cookie);
    expect(res.status).toBe(200);
    const hub = chatRoomsResponseSchema.parse(res.body);
    const row = hub.rooms.find((room) => room.id === roomId);
    expect(row).toBeTruthy();
    expect(row!.counterpart.id).toBe(sellerId);
    expect(row!.lastEvent.kind).toBe("NONE"); // no messages posted yet at this point
  });
});

describe("POST /api/chats/:roomId/messages (CHAT-02)", () => {
  it("answers 200 with a messageSchema-valid body (kind TEXT, sender = caller)", async () => {
    const cookie = await signIn(buyerEmail);
    const res = await request(app)
      .post(`/api/chats/${roomId}/messages`)
      .set("Cookie", cookie)
      .send({ body: "still available?" });
    expect(res.status).toBe(200);
    const message = messageSchema.parse(res.body);
    expect(message.kind).toBe("TEXT");
    if (message.kind === "TEXT") {
      expect(message.body).toBe("still available?");
      expect(message.senderId).toBe(buyerId);
    }
  });

  it("answers 422 for an empty body and for a >2000-char body (shared edge validation)", async () => {
    const cookie = await signIn(buyerEmail);
    for (const body of ["", "x".repeat(2001)]) {
      const res = await request(app)
        .post(`/api/chats/${roomId}/messages`)
        .set("Cookie", cookie)
        .send({ body });
      expect(res.status).toBe(422);
      expect(errorResponseSchema.parse(res.body).error.code).toBe(
        "VALIDATION_ERROR",
      );
    }
  });

  it("answers 422 for a garbage history cursor — never silently page 1", async () => {
    const cookie = await signIn(buyerEmail);
    const res = await request(app)
      .get(`/api/chats/${roomId}/messages?cursor=garbage`)
      .set("Cookie", cookie);
    expect(res.status).toBe(422);
    expect(errorResponseSchema.parse(res.body).error.code).toBe(
      "VALIDATION_ERROR",
    );
  });

  it("serves the history page over REST (one message so far, nextCursor null)", async () => {
    const cookie = await signIn(buyerEmail);
    const res = await request(app)
      .get(`/api/chats/${roomId}/messages`)
      .set("Cookie", cookie);
    expect(res.status).toBe(200);
    const page = messagesPageSchema.parse(res.body);
    expect(page.messages).toHaveLength(1);
    expect(page.messages[0]).toMatchObject({ kind: "TEXT" });
    expect(page.nextCursor).toBeNull();
  });
});

describe("GET /api/listings/:slug — the A5 viewerRoomId signal", () => {
  it("returns the buyer's room id on the detail payload and null for a roomless viewer", async () => {
    const buyerCookie = await signIn(buyerEmail);
    const asBuyer = await request(app)
      .get(`/api/listings/chats-route-${suffix}`)
      .set("Cookie", buyerCookie);
    expect(asBuyer.status).toBe(200);
    // The viewer IS this listing's room buyer — the detail carries their room pointer
    // (the 05-04 Chat CTA's S3 visibility rule consumes it).
    expect(listingDetailSchema.parse(asBuyer.body).viewerRoomId).toBe(roomId);

    const foreignCookie = await signIn(foreignEmail);
    const asForeign = await request(app)
      .get(`/api/listings/chats-route-${suffix}`)
      .set("Cookie", foreignCookie);
    expect(asForeign.status).toBe(200);
    expect(listingDetailSchema.parse(asForeign.body).viewerRoomId).toBeNull();

    const anonymous = await request(app).get(
      `/api/listings/chats-route-${suffix}`,
    );
    expect(anonymous.status).toBe(200);
    expect(listingDetailSchema.parse(anonymous.body).viewerRoomId).toBeNull();
  });
});

describe("POST /api/chats/:roomId/seen (D-13 re-arm)", () => {
  it("answers 200 { ok: true } for a participant", async () => {
    const cookie = await signIn(buyerEmail);
    const res = await request(app)
      .post(`/api/chats/${roomId}/seen`)
      .set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    const room = await prisma.chatRoom.findUnique({
      where: { id: roomId },
      select: { buyerLastSeenAt: true },
    });
    expect(room!.buyerLastSeenAt).not.toBeNull();
  });
});

// CHAT-03 offer routes (05-02): the offer wire surface over supertest with the shared
// schemas as the single source of shape truth. Cases run after the room/message suites
// above (the same roomId/listing fixtures; the happy-path accept below is what flips
// the listing RESERVED). The rate-limit seam stays stubbed at this layer (the factory
// above carries limitOffer) — the real window is offer.service.test.ts's proof.
describe("POST /api/chats/:roomId/offers (CHAT-03)", () => {
  it("answers 401 UNAUTHORIZED without a session (requireAuth)", async () => {
    const res = await request(app)
      .post(`/api/chats/${roomId}/offers`)
      .send({ amount: 500_000 });
    expect(res.status).toBe(401);
    expect(errorResponseSchema.parse(res.body).error.code).toBe("UNAUTHORIZED");
  });

  it("answers 201 with an offerMessageSchema-valid body (kind OFFER, card embedded)", async () => {
    const cookie = await signIn(buyerEmail);
    const res = await request(app)
      .post(`/api/chats/${roomId}/offers`)
      .set("Cookie", cookie)
      .send({ amount: 500_000 });
    expect(res.status).toBe(201);
    const message = offerMessageSchema.parse(res.body);
    expect(message.kind).toBe("OFFER");
    expect(message.senderId).toBe(buyerId);
    expect(message.body).toBeNull();
    expect(message.offer.amount).toBe(500_000);
    expect(message.offer.status).toBe("PENDING");
    expect(message.offer.authorId).toBe(buyerId);
    offerId = message.offer.id;
  });

  it("answers 422 for amount 99, the int4+1 ceiling breach, and a non-integer amount (shared edge bounds)", async () => {
    const cookie = await signIn(buyerEmail);
    for (const amount of [99, 2_147_483_601, 100.5]) {
      const res = await request(app)
        .post(`/api/chats/${roomId}/offers`)
        .set("Cookie", cookie)
        .send({ amount });
      expect(res.status).toBe(422);
      expect(errorResponseSchema.parse(res.body).error.code).toBe(
        "VALIDATION_ERROR",
      );
    }
  });

  it("answers the SAME 404 NOT_FOUND for a foreign caller on all three offer routes (parity)", async () => {
    const cookie = await signIn(foreignEmail);
    for (const doRequest of [
      () =>
        request(app)
          .post(`/api/chats/${roomId}/offers`)
          .set("Cookie", cookie)
          .send({ amount: 500_000 }),
      () =>
        request(app)
          .post(`/api/chats/${roomId}/offers/${offerId}/accept`)
          .set("Cookie", cookie),
      () =>
        request(app)
          .post(`/api/chats/${roomId}/offers/${offerId}/decline`)
          .set("Cookie", cookie),
    ]) {
      const res = await doRequest();
      expect(res.status).toBe(404);
      expect(errorResponseSchema.parse(res.body).error.code).toBe("NOT_FOUND");
    }
  });

  it("answers 409 CONFLICT when the offer's author hits accept on their own offer (self-accept prohibition)", async () => {
    const cookie = await signIn(buyerEmail);
    const res = await request(app)
      .post(`/api/chats/${roomId}/offers/${offerId}/accept`)
      .set("Cookie", cookie);
    expect(res.status).toBe(409);
    expect(errorResponseSchema.parse(res.body).error.code).toBe("CONFLICT");
  });

  it("decline by the recipient answers 200 { ok: true } and the declined offer then rejects accept with 409", async () => {
    const sellerCookie = await signIn(sellerEmail);
    const declined = await request(app)
      .post(`/api/chats/${roomId}/offers/${offerId}/decline`)
      .set("Cookie", sellerCookie);
    expect(declined.status).toBe(200);
    expect(declined.body).toEqual({ ok: true });

    const accepted = await request(app)
      .post(`/api/chats/${roomId}/offers/${offerId}/accept`)
      .set("Cookie", sellerCookie);
    expect(accepted.status).toBe(409);
    expect(errorResponseSchema.parse(accepted.body).error.code).toBe(
      "CONFLICT",
    );
  });

  it("accepts the recipient's happy path with the ack shape and the history tail reads the ACCEPTED card (server truth over the wire)", async () => {
    const buyerCookie = await signIn(buyerEmail);
    const sellerCookie = await signIn(sellerEmail);
    // A fresh offer (the previous one is terminal — D-06: the author may re-offer).
    const made = await request(app)
      .post(`/api/chats/${roomId}/offers`)
      .set("Cookie", buyerCookie)
      .send({ amount: 450_000 });
    expect(made.status).toBe(201);
    const fresh = offerMessageSchema.parse(made.body);

    const res = await request(app)
      .post(`/api/chats/${roomId}/offers/${fresh.offer.id}/accept`)
      .set("Cookie", sellerCookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });

    // Server truth over the wire: the room's history tail is the OFFER message whose
    // card now reads ACCEPTED (the accept transaction's committed state).
    const history = await request(app)
      .get(`/api/chats/${roomId}/messages`)
      .set("Cookie", buyerCookie);
    expect(history.status).toBe(200);
    const page = messagesPageSchema.parse(history.body);
    const tail = page.messages[0];
    expect(tail.kind).toBe("OFFER");
    if (tail.kind === "OFFER") {
      expect(tail.offer.id).toBe(fresh.offer.id);
      expect(tail.offer.status).toBe("ACCEPTED");
      expect(tail.offer.amount).toBe(450_000);
    }
  });
});

// The 18-01 wire tracer (UI-10/D-12): GET /api/chats projects a DISPLAY-ONLY,
// viewer-role-keyed unreadCount per room — the count of room messages whose
// senderId differs from the viewer and whose createdAt is strictly after the
// VIEWER's own role-keyed lastSeen column (stampSeen's buyer/seller discipline).
// The pins stamp both lastSeen columns directly (the read-back idiom the seen
// describe above uses) and prove the T-18-02 discipline: a viewer's OWN latest
// message never counts, and the counterpart's unseen state never leaks into the
// other seat's row. The room's history at this point is exactly the suite's
// earlier buyer-sent rows (TEXT + two OFFER messages — the seller posts none
// until these pins), so every expected count below is deterministic.
describe("GET /api/chats — the unreadCount projection (18-01 wire tracer)", () => {
  /** Stamp one role-keyed lastSeen column directly (the D-13 test control). */
  function stampLastSeen(
    column: "buyerLastSeenAt" | "sellerLastSeenAt",
    when: Date | null,
  ) {
    return prisma.chatRoom.update({
      where: { id: roomId },
      data: { [column]: when },
    });
  }

  /** Fetch the hub as the given seat and return THIS room's row. */
  async function hubRow(cookie: string) {
    const res = await request(app).get("/api/chats").set("Cookie", cookie);
    expect(res.status).toBe(200);
    const hub = chatRoomsResponseSchema.parse(res.body);
    const row = hub.rooms.find((room) => room.id === roomId);
    expect(row).toBeTruthy();
    return row!;
  }

  it("counts the counterpart's messages strictly after the viewer's role-keyed lastSeen", async () => {
    const buyerCookie = await signIn(buyerEmail);
    const sellerCookie = await signIn(sellerEmail);
    // Back-date the buyer's seen stamp, then have the SELLER send two texts:
    // both land strictly after the buyer's lastSeen → the buyer's row counts 2.
    // (The buyer's own earlier suite messages never count — senderId filter.)
    await stampLastSeen("buyerLastSeenAt", new Date(Date.now() - 60_000));
    for (const body of ["unseen one", "unseen two"]) {
      const sent = await request(app)
        .post(`/api/chats/${roomId}/messages`)
        .set("Cookie", sellerCookie)
        .send({ body });
      expect(sent.status).toBe(200);
    }
    const row = await hubRow(buyerCookie);
    expect(row.unreadCount).toBe(2);
  });

  it("projects 0 when the room's latest message is the viewer's OWN (T-18-02 role-keyed discipline)", async () => {
    const buyerCookie = await signIn(buyerEmail);
    const sellerCookie = await signIn(sellerEmail);
    // The buyer sends the room's latest message, and BOTH lastSeen stamps are
    // set to the instant just before it: the buyer's own send is strictly after
    // their lastSeen yet must count 0 (own sends never count), and the seller's
    // stale-until-now state must not leak into the buyer's row.
    const beforeOwn = new Date();
    const sent = await request(app)
      .post(`/api/chats/${roomId}/messages`)
      .set("Cookie", buyerCookie)
      .send({ body: "my own latest" });
    expect(sent.status).toBe(200);
    await stampLastSeen("buyerLastSeenAt", beforeOwn);
    await stampLastSeen("sellerLastSeenAt", beforeOwn);
    const buyerRow = await hubRow(buyerCookie);
    expect(buyerRow.unreadCount).toBe(0);
    // Positive control from the other seat: the same message counts for the
    // SELLER (their only unseen buyer message is this one — every earlier
    // buyer row precedes the stamp) — the projection is role-keyed, not global.
    const sellerRow = await hubRow(sellerCookie);
    expect(sellerRow.unreadCount).toBe(1);
  });

  it("treats a never-stamped lastSeen (NULL) as everything-unread", async () => {
    const buyerCookie = await signIn(buyerEmail);
    // NULL lastSeen = no visit yet: every counterpart-sent message in the room
    // is unread (the projection coalesces NULL to -infinity) — the seller's two
    // texts from the first pin. The buyer's own sends never count.
    await stampLastSeen("buyerLastSeenAt", null);
    const row = await hubRow(buyerCookie);
    expect(row.unreadCount).toBe(2);
  });
});
