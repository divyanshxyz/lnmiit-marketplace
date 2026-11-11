import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import { errorResponseSchema, sessionResponseSchema } from "@lnm/shared";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import type { OtpJob } from "../../workers/mail.types";
import { mailQueue } from "../../workers/queues";

// Same isolation rule as auth.routes.test.ts: stub the producer seam (the real
// shared "mail" queue belongs to the worker integration suite) and the rateLimit
// seam (route tests share one loopback IP).
vi.mock("../../workers/queues", () => ({
  mailQueue: { add: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("../../api/middleware/rateLimit", () => ({
  limitOtpSend: vi.fn().mockResolvedValue(undefined),
  limitOtpVerify: vi.fn().mockResolvedValue(undefined),
}));

// Route-level AUTH-04 tests over real HTTP (supertest). A session is minted the
// honest way — request-otp -> verify-otp — so the cookies are the real mp_at/mp_rt
// pair and requireAuth exercises its full path.
const app = createApp();

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const email = `users-route-test-${suffix}@lnmiit.ac.in`;
const otherEmail = `users-route-other-${suffix}@lnmiit.ac.in`;
const usedEmails = [email, otherEmail];

// Cookies are cached per email: a second request-otp for the same address hits the
// 60s Postgres resend cooldown (by design), so tests that share an email share the
// session minted on first use.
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

const completePayload = {
  displayName: "Test Student",
  hostel: "BH1",
  batch: 2023,
};

afterAll(async () => {
  // Child-first cleanup (foundation.db.test.ts discipline).
  await prisma.otpCode.deleteMany({ where: { email: { in: usedEmails } } });
  await prisma.refreshToken.deleteMany({
    where: { user: { email: { in: usedEmails } } },
  });
  await prisma.user.deleteMany({ where: { email: { in: usedEmails } } });
  await prisma.$disconnect();
});

describe("PUT /api/users/me", () => {
  it("returns 401 UNAUTHORIZED without a session cookie", async () => {
    const res = await request(app).put("/api/users/me").send(completePayload);
    expect(res.status).toBe(401);
    const body = errorResponseSchema.parse(res.body);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("returns 200, updates all three fields, and flips profileComplete true (D-04)", async () => {
    const cookie = await signIn(email);
    const res = await request(app)
      .put("/api/users/me")
      .set("Cookie", cookie)
      .send(completePayload);
    expect(res.status).toBe(200);
    const body = sessionResponseSchema.parse(res.body);
    expect(body.user.displayName).toBe("Test Student");
    expect(body.user.hostel).toBe("BH1");
    expect(body.user.batch).toBe(2023);
    expect(body.profileComplete).toBe(true);
    // ...and the DB row is the caller's own
    const row = await prisma.user.findUnique({ where: { email } });
    expect(row?.hostel).toBe("BH1");
  });

  it("is idempotent: a repeat PUT with the identical payload returns the same 200", async () => {
    const cookie = await signIn(email);
    const first = await request(app)
      .put("/api/users/me")
      .set("Cookie", cookie)
      .send(completePayload);
    const second = await request(app)
      .put("/api/users/me")
      .set("Cookie", cookie)
      .send(completePayload);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body);
  });

  it("returns 422 contract-parsed errors for hostel BH5, batch 2028, and a 41-char displayName", async () => {
    const cookie = await signIn(email);
    for (const payload of [
      { ...completePayload, hostel: "BH5" },
      { ...completePayload, batch: 2028 },
      { ...completePayload, displayName: "x".repeat(41) },
    ]) {
      const res = await request(app)
        .put("/api/users/me")
        .set("Cookie", cookie)
        .send(payload);
      expect(res.status).toBe(422);
      const body = errorResponseSchema.parse(res.body);
      expect(body.error.code).toBe("VALIDATION_ERROR");
    }
  });

  // Re-pinned (15-02, D-10): the old ceiling probe asserted batch 2027 -> 422;
  // the shared bound moved to BATCH_MAX_ENTRY_YEAR=2027, so the assertion flips
  // aim — 2028 is the rejected ceiling now, and 2027 passes at the API edge
  // (the schema-edge counterpart is profile.test.ts's accepts-2027 probe).
  it("accepts the widened 2027 entry batch at the API edge and persists it (D-10)", async () => {
    const cookie = await signIn(email);
    const res = await request(app)
      .put("/api/users/me")
      .set("Cookie", cookie)
      .send({ ...completePayload, batch: 2027 });
    expect(res.status).toBe(200);
    const body = sessionResponseSchema.parse(res.body);
    expect(body.user.batch).toBe(2027);
    const row = await prisma.user.findUnique({ where: { email } });
    expect(row?.batch).toBe(2027);
  });

  it("accepts two rapid parallel PUTs from the same user without conflict errors", async () => {
    const cookie = await signIn(otherEmail);
    const [a, b] = await Promise.all([
      request(app)
        .put("/api/users/me")
        .set("Cookie", cookie)
        .send({ displayName: "Parallel A", hostel: "GH", batch: 2024 }),
      request(app)
        .put("/api/users/me")
        .set("Cookie", cookie)
        .send({ displayName: "Parallel B", hostel: "BH2", batch: 2025 }),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    // Backstop row: the final state is ONE of the submitted payloads.
    const row = await prisma.user.findUnique({ where: { email: otherEmail } });
    const finalState = {
      displayName: row?.displayName,
      hostel: row?.hostel,
      batch: row?.batch,
    };
    expect([
      { displayName: "Parallel A", hostel: "GH", batch: 2024 },
      { displayName: "Parallel B", hostel: "BH2", batch: 2025 },
    ]).toContainEqual(finalState);
  });
});
