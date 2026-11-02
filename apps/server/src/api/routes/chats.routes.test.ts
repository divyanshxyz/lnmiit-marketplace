import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  chatRoomDetailSchema,
  chatRoomsResponseSchema,
  errorResponseSchema,
  listingDetailSchema,
  messageSchema,
  messagesPageSchema,
  roomCreatedResponseSchema,
} from "@lnm/shared";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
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

const cookieCache = new Map<string, string>();

/** Sign the email in via the real OTP flow and return the cookie header line. */
async function signIn(asEmail: string): Promise<string> {
  const cached = cookieCache.get(asEmail);
  if (cached) return cached;
  await request(app).post("/api/auth/request-otp").send({ email: asEmail });
  const code = vi
    .mocked(mailQueue.add)
    .mock.calls.findLast(([, payload]) => payload.to === asEmail)?.[1].code;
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
