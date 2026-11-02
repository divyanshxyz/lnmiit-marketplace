import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  errorResponseSchema,
  feedResponseSchema,
  listingDetailSchema,
} from "@lnm/shared";
import { createApp } from "../../app";
import { AppError } from "../../api/middleware/appError";
import { limitListingCreate } from "../../api/middleware/rateLimit";
import { prisma } from "../../lib/prisma";
import type { OtpJob } from "../../workers/mail.types";
import { mailQueue } from "../../workers/queues";

// Same isolation rule as users.routes.test.ts: stub the producer seam (the real
// shared "mail" queue belongs to the worker integration suite) and the rateLimit
// seam (route tests share one loopback IP; the 429 path rejects the stub explicitly).
// GET routes invoke neither seam — the stubs exist because createApp() loads the auth
// routes and the listing service that do. Cloudinary is stubbed so the PUT image-diff
// proof never leaves the process (destroy assertions read the mock's recorded calls).
vi.mock("../../workers/queues", () => ({
  mailQueue: { add: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("../../api/middleware/rateLimit", () => ({
  limitOtpSend: vi.fn().mockResolvedValue(undefined),
  limitOtpVerify: vi.fn().mockResolvedValue(undefined),
  limitListingCreate: vi.fn().mockResolvedValue(undefined),
  limitUploadSign: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("cloudinary", () => ({
  v2: {
    // config is applied at import by src/config/cloudinary.ts (the 04-03 L-1 fix) — the
    // mock must carry it or the transitive listing.service import crashes at load.
    config: vi.fn(),
    uploader: { destroy: vi.fn().mockResolvedValue({ result: "ok" }) },
    utils: { api_sign_request: vi.fn(() => "stub-signature") },
  },
}));

// Route-level DISC-01 tests over real HTTP (supertest): the feed is browsable with NO
// session cookie, 422s flow through the shared error contract, and a real session
// still gets the hostel-first feed. Fixtures are suffix-scoped via prisma directly.
const app = createApp();

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const email = `listings-route-test-${suffix}@lnmiit.ac.in`;
const crudEmail = `listings-crud-seller-${suffix}@lnmiit.ac.in`;
const viewerEmail = `listings-crud-viewer-${suffix}@lnmiit.ac.in`;
const usedEmails = [email, crudEmail, viewerEmail];
let sellerId: string;
let crudSellerId: string;
let viewerId: string;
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
  // SellerId-guarded child-first cleanup (foundation.db.test.ts CR-01 discipline):
  // a failed beforeAll leaves the ids unset — Prisma deleteMany ignores `undefined`
  // filters, so an unguarded cleanup would wipe rows it does not own on the shared
  // Neon dev branch. Listings are keyed on the seller EMAIL so the CRUD suite's
  // lazily-minted users are covered without plumbing their ids through every test.
  if (!sellerId && !crudSellerId && !viewerId) return;
  await prisma.listing.deleteMany({
    where: { seller: { email: { in: usedEmails } } },
  });
  await prisma.otpCode.deleteMany({ where: { email: { in: usedEmails } } });
  await prisma.refreshToken.deleteMany({
    where: { user: { email: { in: usedEmails } } },
  });
  await prisma.user.deleteMany({ where: { email: { in: usedEmails } } });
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

// The 03-05 seller CRUD data plane (LIST-01/02/03) over real HTTP with real sessions.
// The seller and a second viewer mint sessions through the honest OTP flow; every
// foreign/tombstoned case asserts 404 NOT_FOUND through the shared error contract
// (prohibition 2 — never 403, no existence leak).
describe("listing CRUD (LIST-01/02/03, 03-05)", () => {
  const img1 = `listings/crud-a-${suffix}`;
  const img2 = `listings/crud-b-${suffix}`;
  const img3 = `listings/crud-c-${suffix}`;

  const validPayload = () => ({
    title: "Crud Round Trip Cycle",
    description: "Created by the 03-05 route suite",
    category: "CYCLES",
    price: 123_400, // integer paise
    condition: "GOOD",
    negotiable: true,
    hostel: "BH1",
    imagePublicIds: [img1, img2],
  });

  /** Create a listing over HTTP and return the parsed 201 detail. */
  async function createViaApi(cookie: string, payload = validPayload()) {
    const res = await request(app)
      .post("/api/listings")
      .set("Cookie", cookie)
      .send(payload);
    expect(res.status).toBe(201);
    return listingDetailSchema.parse(res.body);
  }

  beforeAll(async () => {
    // Mint both sessions through the real OTP flow, then give the seller a profile —
    // the detail contract's seller block (displayName/hostel/batch/memberSince).
    await signIn(crudEmail);
    await signIn(viewerEmail);
    const crudUser = await prisma.user.findUnique({
      where: { email: crudEmail },
      select: { id: true },
    });
    const viewerUser = await prisma.user.findUnique({
      where: { email: viewerEmail },
      select: { id: true },
    });
    crudSellerId = crudUser!.id;
    viewerId = viewerUser!.id;
    await prisma.user.update({
      where: { email: crudEmail },
      data: { displayName: "Crud Seller", hostel: "BH2", batch: 2024 },
    });
  });

  it("answers 401 UNAUTHORIZED for an unauthenticated POST (posting requires auth)", async () => {
    const res = await request(app).post("/api/listings").send(validPayload());
    expect(res.status).toBe(401);
    const body = errorResponseSchema.parse(res.body);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("answers 422 through the shared error contract for an invalid body", async () => {
    const cookie = await signIn(crudEmail);
    const res = await request(app)
      .post("/api/listings")
      .set("Cookie", cookie)
      .send({ ...validPayload(), imagePublicIds: ["elsewhere/pic-1"] });
    expect(res.status).toBe(422);
    const body = errorResponseSchema.parse(res.body);
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });

  it("answers 429 RATE_LIMITED when the D-07 posting cap is exhausted", async () => {
    const cookie = await signIn(crudEmail);
    vi.mocked(limitListingCreate).mockRejectedValueOnce(
      new AppError(
        429,
        "RATE_LIMITED",
        "You've reached today's posting limit. Try again tomorrow.",
      ),
    );
    const res = await request(app)
      .post("/api/listings")
      .set("Cookie", cookie)
      .send(validPayload());
    expect(res.status).toBe(429);
    const body = errorResponseSchema.parse(res.body);
    expect(body.error.code).toBe("RATE_LIMITED");
  });

  it("creates with images in pick order and serves the detail round-trip with per-viewer isOwner", async () => {
    const sellerCookie = await signIn(crudEmail);
    const created = await createViaApi(sellerCookie);
    // 201 detail: the seller sees isOwner true; images carry sortOrder = pick index.
    expect(created.isOwner).toBe(true);
    expect(created.slug).toMatch(/^crud-round-trip-cycle-[0-9a-f]{8}$/);
    expect(created.status).toBe("AVAILABLE");
    expect(created.images).toEqual([
      { publicId: img1, sortOrder: 0 },
      { publicId: img2, sortOrder: 1 },
    ]);
    expect(created.seller.displayName).toBe("Crud Seller");
    expect(created.seller.hostel).toBe("BH2");
    expect(created.seller.batch).toBe(2024);
    expect(typeof created.seller.memberSince).toBe("string");

    // 200 round-trip through GET /:slug — same contract, per-viewer isOwner.
    const asSeller = await request(app)
      .get(`/api/listings/${created.slug}`)
      .set("Cookie", sellerCookie);
    expect(asSeller.status).toBe(200);
    expect(listingDetailSchema.parse(asSeller.body).isOwner).toBe(true);

    const asViewer = await request(app)
      .get(`/api/listings/${created.slug}`)
      .set("Cookie", await signIn(viewerEmail));
    expect(asViewer.status).toBe(200);
    const viewerDetail = listingDetailSchema.parse(asViewer.body);
    expect(viewerDetail.isOwner).toBe(false);
    expect(viewerDetail.images).toEqual(created.images);
    expect(viewerDetail.moreFromSeller).toEqual(
      expect.not.arrayContaining([
        expect.objectContaining({ slug: created.slug }),
      ]),
    );

    const anonymous = await request(app).get(`/api/listings/${created.slug}`);
    expect(anonymous.status).toBe(200);
    expect(listingDetailSchema.parse(anonymous.body).isOwner).toBe(false);
  });

  it("answers 404 for a foreign PUT and a foreign DELETE — never 403 (prohibition 2)", async () => {
    const sellerCookie = await signIn(crudEmail);
    const created = await createViaApi(sellerCookie);
    const viewerCookie = await signIn(viewerEmail);

    const put = await request(app)
      .put(`/api/listings/${created.slug}`)
      .set("Cookie", viewerCookie)
      .send(validPayload());
    expect(put.status).toBe(404);
    const putBody = errorResponseSchema.parse(put.body);
    expect(putBody.error.code).toBe("NOT_FOUND");

    const del = await request(app)
      .delete(`/api/listings/${created.slug}`)
      .set("Cookie", viewerCookie);
    expect(del.status).toBe(404);
    const delBody = errorResponseSchema.parse(del.body);
    expect(delBody.error.code).toBe("NOT_FOUND");

    // The foreign attempts left the listing untouched.
    const after = await request(app).get(`/api/listings/${created.slug}`);
    expect(after.status).toBe(200);
    expect(listingDetailSchema.parse(after.body).title).toBe(
      "Crud Round Trip Cycle",
    );
  });

  it("answers 404 for a missing or tombstoned slug on GET /:slug", async () => {
    const missing = await request(app).get("/api/listings/no-such-slug-404");
    expect(missing.status).toBe(404);
    expect(errorResponseSchema.parse(missing.body).error.code).toBe(
      "NOT_FOUND",
    );
    // tombSlug is seeded tombstoned in the outer beforeAll.
    const tombstoned = await request(app).get(`/api/listings/${tombSlug}`);
    expect(tombstoned.status).toBe(404);
    expect(errorResponseSchema.parse(tombstoned.body).error.code).toBe(
      "NOT_FOUND",
    );
  });

  it("edits fields, replaces image rows in order, keeps the slug, and destroys removed assets after commit", async () => {
    const cookie = await signIn(crudEmail);
    const created = await createViaApi(cookie, {
      ...validPayload(),
      title: "Diff Target Cycle",
      imagePublicIds: [img1, img2, img3],
    });
    const destroyMock = vi.mocked(
      (await import("cloudinary")).v2.uploader.destroy,
    );
    destroyMock.mockClear();

    const res = await request(app)
      .put(`/api/listings/${created.slug}`)
      .set("Cookie", cookie)
      .send({
        ...validPayload(),
        title: "Diff Target Cycle Renamed",
        price: 222_300,
        negotiable: false,
        imagePublicIds: [img2, img1], // reordered, img3 removed
      });
    expect(res.status).toBe(200);
    const detail = listingDetailSchema.parse(res.body);
    expect(detail.slug).toBe(created.slug); // Pitfall 8: edit never changes the slug
    expect(detail.title).toBe("Diff Target Cycle Renamed");
    expect(detail.price).toBe(222_300);
    expect(detail.negotiable).toBe(false);
    expect(detail.images).toEqual([
      { publicId: img2, sortOrder: 0 },
      { publicId: img1, sortOrder: 1 },
    ]);
    // Exactly the removed asset was destroyed — AFTER the DB transaction committed
    // (the 200 body already reflects the new rows), never inside it (Pitfall 7).
    expect(destroyMock).toHaveBeenCalledTimes(1);
    expect(destroyMock).toHaveBeenCalledWith(img3);
  });

  it("never destroys a publicId still referenced by another listing (04-review H-01 referenced-set guard)", async () => {
    // The attack path from the review: public ids are public (they ride the
    // delivery URLs), and imagePublicIds validation is regex-only — so a second
    // account can attach a victim's live publicId to its own listing and edit it
    // away. The destroy must consult the referenced set over ALL listings, not
    // just the edited one.
    const shared = `listings/crud-shared-${suffix}`;
    const victimCookie = await signIn(crudEmail);
    const attackerCookie = await signIn(viewerEmail);
    const victim = await createViaApi(victimCookie, {
      ...validPayload(),
      title: "Shared Asset Victim",
      imagePublicIds: [shared],
    });
    const attackerListing = await createViaApi(attackerCookie, {
      ...validPayload(),
      title: "Shared Asset Attacker",
      imagePublicIds: [shared], // regex-legal foreign attach — the attack path
    });
    const destroyMock = vi.mocked(
      (await import("cloudinary")).v2.uploader.destroy,
    );
    destroyMock.mockClear();

    // The attacker edits its listing to drop the victim's publicId.
    const attackerEdit = await request(app)
      .put(`/api/listings/${attackerListing.slug}`)
      .set("Cookie", attackerCookie)
      .send({
        ...validPayload(),
        title: "Shared Asset Attacker Renamed",
        imagePublicIds: [img1], // the shared id leaves the attacker's set
      });
    expect(attackerEdit.status).toBe(200);
    // The shared asset survives: the victim's ListingImage row still references
    // it, so the referenced-set subtraction empties the destroy list entirely.
    expect(destroyMock).not.toHaveBeenCalledWith(shared);
    expect(destroyMock).not.toHaveBeenCalled();

    // The victim's listing still serves its image untouched.
    const victimDetail = await request(app)
      .get(`/api/listings/${victim.slug}`)
      .set("Cookie", victimCookie);
    expect(victimDetail.status).toBe(200);
    expect(listingDetailSchema.parse(victimDetail.body).images).toEqual([
      { publicId: shared, sortOrder: 0 },
    ]);

    // The guard is not over-broad: when the LAST reference goes away, the
    // destroy fires for the shared id.
    const victimEdit = await request(app)
      .put(`/api/listings/${victim.slug}`)
      .set("Cookie", victimCookie)
      .send({
        ...validPayload(),
        title: "Shared Asset Victim Renamed",
        imagePublicIds: [img2],
      });
    expect(victimEdit.status).toBe(200);
    expect(destroyMock).toHaveBeenCalledTimes(1);
    expect(destroyMock).toHaveBeenCalledWith(shared);
  });

  it("serves GET /mine newest-first through the feed contract with nextCursor null", async () => {
    const cookie = await signIn(crudEmail);
    // Slugs derive from the TITLE (slugify + suffix), so the pair is identified by
    // its own created slugs — not by any prefix heuristic.
    const older = await createViaApi(cookie, {
      ...validPayload(),
      title: "Mine Alpha Cycle",
    });
    const newer = await createViaApi(cookie, {
      ...validPayload(),
      title: "Mine Bravo Cycle",
    });
    const res = await request(app)
      .get("/api/listings/mine")
      .set("Cookie", cookie);
    expect(res.status).toBe(200);
    const body = feedResponseSchema.parse(res.body);
    expect(body.nextCursor).toBeNull();
    const mine = body.items.filter((item) =>
      [older.slug, newer.slug].includes(item.slug),
    );
    // Newest first: the later create leads.
    expect(mine.map((item) => item.slug)).toEqual([newer.slug, older.slug]);
    // The viewer's listings never appear in the seller's /mine.
    const asViewer = await request(app)
      .get("/api/listings/mine")
      .set("Cookie", await signIn(viewerEmail));
    expect(asViewer.status).toBe(200);
    const viewerFeed = feedResponseSchema.parse(asViewer.body);
    expect(viewerFeed.items.map((item) => item.slug)).not.toContain(newer.slug);
    expect(viewerFeed.items.map((item) => item.slug)).not.toContain(older.slug);
  });

  it("deletes via the tombstone: 200 ok:true, second DELETE 404, PUT after DELETE 404, GET 404", async () => {
    const cookie = await signIn(crudEmail);
    const created = await createViaApi(cookie, {
      ...validPayload(),
      title: "Doomed Cycle",
    });

    const first = await request(app)
      .delete(`/api/listings/${created.slug}`)
      .set("Cookie", cookie);
    expect(first.status).toBe(200);
    // The smallest shared-contract-compliant acknowledgement body.
    expect(first.body).toEqual({ ok: true });

    // Idempotency truth: deleting an already-deleted listing answers 404.
    const second = await request(app)
      .delete(`/api/listings/${created.slug}`)
      .set("Cookie", cookie);
    expect(second.status).toBe(404);
    expect(errorResponseSchema.parse(second.body).error.code).toBe("NOT_FOUND");

    // Editing a tombstoned listing answers 404 too.
    const put = await request(app)
      .put(`/api/listings/${created.slug}`)
      .set("Cookie", cookie)
      .send(validPayload());
    expect(put.status).toBe(404);
    expect(errorResponseSchema.parse(put.body).error.code).toBe("NOT_FOUND");

    // And the detail read is gone for everyone.
    const gone = await request(app).get(`/api/listings/${created.slug}`);
    expect(gone.status).toBe(404);
  });
});
