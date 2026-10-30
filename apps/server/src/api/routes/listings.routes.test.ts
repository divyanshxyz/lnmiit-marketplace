import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponseSchema, feedResponseSchema } from "@lnm/shared";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import { mailQueue } from "../../workers/queues";

// Same isolation rule as users.routes.test.ts: stub the producer seam (the real
// shared "mail" queue belongs to the worker integration suite) and the rateLimit
// seam (route tests share one loopback IP). GET /api/listings invokes neither seam —
// the stubs exist because createApp() loads the auth routes that do.
vi.mock("../../workers/queues", () => ({
  mailQueue: { add: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("../../api/middleware/rateLimit", () => ({
  limitOtpSend: vi.fn().mockResolvedValue(undefined),
  limitOtpVerify: vi.fn().mockResolvedValue(undefined),
}));

// Route-level DISC-01 tests over real HTTP (supertest): the feed is browsable with NO
// session cookie, 422s flow through the shared error contract, and a real session
// still gets the hostel-first feed. Fixtures are suffix-scoped via prisma directly.
const app = createApp();

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const email = `listings-route-test-${suffix}@lnmiit.ac.in`;
let sellerId: string;
let availASlug: string;
let availBSlug: string;
let tombSlug: string;
let soldSlug: string;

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
  const user = await prisma.user.create({
    data: { email },
    select: { id: true },
  });
  sellerId = user.id;
  availASlug = `route-avail-a-${suffix}`;
  availBSlug = `route-avail-b-${suffix}`;
  tombSlug = `route-tomb-${suffix}`;
  soldSlug = `route-sold-${suffix}`;
  await prisma.listing.create({
    data: {
      sellerId,
      slug: availASlug,
      title: "Route test available A",
      description: "Seeded by listings.routes.test.ts",
      category: "MISC",
      price: 7_777_00, // ₹7777 — outside every other suite's price-boundary windows
      condition: "FAIR",
      hostel: "GH",
      images: {
        create: [{ publicId: `listings/route-a-${suffix}`, sortOrder: 0 }],
      },
    },
  });
  await prisma.listing.create({
    data: {
      sellerId,
      slug: availBSlug,
      title: "Route test available B",
      description: "Seeded by listings.routes.test.ts",
      category: "MISC",
      price: 7_777_00,
      condition: "FAIR",
      hostel: "GH",
      images: {
        create: [{ publicId: `listings/route-b-${suffix}`, sortOrder: 0 }],
      },
    },
  });
  await prisma.listing.create({
    data: {
      sellerId,
      slug: tombSlug,
      title: "Route test tombstoned",
      description: "Seeded by listings.routes.test.ts",
      category: "MISC",
      price: 7_777_00,
      condition: "FAIR",
      hostel: "GH",
      deletedAt: new Date(),
    },
  });
  await prisma.listing.create({
    data: {
      sellerId,
      slug: soldSlug,
      title: "Route test sold",
      description: "Seeded by listings.routes.test.ts",
      category: "MISC",
      price: 7_777_00,
      condition: "FAIR",
      hostel: "GH",
      status: "SOLD",
    },
  });
});

afterAll(async () => {
  // SellerId-guarded child-first cleanup (foundation.db.test.ts CR-01 discipline).
  if (!sellerId) return;
  await prisma.listing.deleteMany({ where: { sellerId } });
  await prisma.otpCode.deleteMany({ where: { email } });
  await prisma.refreshToken.deleteMany({ where: { user: { email } } });
  await prisma.user.deleteMany({ where: { email } });
  await prisma.$disconnect();
});

describe("GET /api/listings", () => {
  it("serves an anonymous visitor (no cookie) a Zod-valid feed of AVAILABLE rows", async () => {
    const res = await request(app).get("/api/listings");
    expect(res.status).toBe(200);
    const body = feedResponseSchema.parse(res.body);
    const slugs = body.items.map((item) => item.slug);
    // Correct AND complete for this suite's rows (other suites' AVAILABLE rows may
    // legitimately interleave — parallel suites share the dev branch).
    expect(slugs).toEqual(expect.arrayContaining([availASlug, availBSlug]));
    // Tombstoned and non-AVAILABLE rows never leak (T-03-07).
    expect(slugs).not.toContain(tombSlug);
    expect(slugs).not.toContain(soldSlug);
    expect(
      body.nextCursor === null || typeof body.nextCursor === "string",
    ).toBe(true);
  });

  it("serves ranked search results for a non-blank q — the DISC-03 branch (03-03)", async () => {
    // q="route" matches all four suite rows by title; the tombstoned and SOLD rows
    // must still never surface through the search path (T-03-07 on the q branch).
    const res = await request(app).get("/api/listings?q=route");
    expect(res.status).toBe(200);
    const body = feedResponseSchema.parse(res.body);
    const slugs = body.items.map((item) => item.slug);
    expect(slugs).toEqual(expect.arrayContaining([availASlug, availBSlug]));
    expect(slugs).not.toContain(tombSlug);
    expect(slugs).not.toContain(soldSlug);
  });

  it("answers 422 through the shared error contract for an invalid category enum", async () => {
    const res = await request(app).get("/api/listings?category=BICYCLES");
    expect(res.status).toBe(422);
    const body = errorResponseSchema.parse(res.body);
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });

  it("answers 422 for a garbage cursor — never silently page 1", async () => {
    const res = await request(app).get("/api/listings?cursor=garbage");
    expect(res.status).toBe(422);
    const body = errorResponseSchema.parse(res.body);
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });

  it("still serves 200 to a real signed-in session with a hostel (hostel-first path)", async () => {
    const cookie = await signIn(email);
    // Give the fresh user a hostel — DISC-05's viewerHostel input.
    await prisma.user.update({
      where: { email },
      data: { hostel: "BH1", displayName: "Route Tester", batch: 2023 },
    });
    const res = await request(app).get("/api/listings").set("Cookie", cookie);
    expect(res.status).toBe(200);
    const body = feedResponseSchema.parse(res.body);
    expect(body.items.map((item) => item.slug)).toEqual(
      expect.arrayContaining([availASlug, availBSlug]),
    );
  });
});
