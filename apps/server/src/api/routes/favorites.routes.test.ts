import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import type { OtpJob } from "../../workers/mail.types";
import { mailQueue } from "../../workers/queues";

// Route-level contract tests for the favorites data plane (FAV-01/02) over real
// HTTP (supertest) with a real OTP session — the reports/chats idiom. These exist
// because the router's read routes had NO API-level coverage: the DB suite tests
// the repo's bare-array return directly and the client tests mock fetch, so the
// missing response envelope ({ slugs } / { items } around the service's array)
// 422'd every GET at the HTTP layer since 04-02 while every gate stayed green.
// The wrap is the regression under test: a bare-array service return must parse
// through the shared z.object contracts — empty arrays included (the old code
// rejected [] exactly as loudly as a populated one).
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
  limitReport: vi.fn().mockResolvedValue(undefined),
}));

const app = createApp();

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const saverEmail = `favorites-route-${suffix}@lnmiit.ac.in`;
let saverId: string;
let cookie: string;

/** Sign the email in via the real OTP flow and return the cookie header line (chats idiom). */
async function signIn(asEmail: string): Promise<string> {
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
  return Array.isArray(cookies)
    ? cookies.map((c) => c.split(";")[0]).join("; ")
    : cookies;
}

beforeAll(async () => {
  const saver = await prisma.user.create({
    data: { email: saverEmail },
    select: { id: true },
  });
  saverId = saver.id;
  cookie = await signIn(saverEmail);
});

afterAll(async () => {
  // Saver-guarded cleanup (01-REVIEW CRITICAL CR-01): the fresh saver owns no
  // favorites (the unknown-slug save 404s before any write), so deleting the
  // user is the whole teardown.
  if (saverId) {
    await prisma.user.delete({ where: { id: saverId } });
  }
});

describe("favorites routes — the read contract envelope (FAV-02)", () => {
  it("401s the ids snapshot without a session", async () => {
    const res = await request(app).get("/api/favorites/ids");
    expect(res.status).toBe(401);
  });

  it("GET /ids answers 200 { slugs: [...] } — the wrapped envelope, not the raw array", async () => {
    const res = await request(app)
      .get("/api/favorites/ids")
      .set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ slugs: [] });
  });

  it("GET / answers 200 { items: [...] } — the saved page's wrapped envelope", async () => {
    const res = await request(app).get("/api/favorites").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [] });
  });

  it("POST /:slug for an unknown slug 404s before any write (no existence leak)", async () => {
    const res = await request(app)
      .post("/api/favorites/never-a-real-slug")
      .set("Cookie", cookie);
    expect(res.status).toBe(404);
    expect(res.body.error?.code).toBe("NOT_FOUND");
    // The failed write left the snapshot untouched — still the wrapped empty.
    const ids = await request(app)
      .get("/api/favorites/ids")
      .set("Cookie", cookie);
    expect(ids.body).toEqual({ slugs: [] });
  });
});
