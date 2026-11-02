import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  errorResponseSchema,
  uploadSignatureResponseSchema,
} from "@lnm/shared";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import type { OtpJob } from "../../workers/mail.types";
import { mailQueue } from "../../workers/queues";
import { limitUploadSign } from "../../api/middleware/rateLimit";

// Same isolation rule as users.routes.test.ts: stub the producer seam (the real
// shared "mail" queue belongs to the worker integration suite) and the rateLimit
// seam (route tests share one loopback IP — the 24h real windows would exhaust).
vi.mock("../../workers/queues", () => ({
  mailQueue: { add: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("../../api/middleware/rateLimit", () => ({
  limitOtpSend: vi.fn().mockResolvedValue(undefined),
  limitOtpVerify: vi.fn().mockResolvedValue(undefined),
  limitListingCreate: vi.fn().mockResolvedValue(undefined),
  limitUploadSign: vi.fn().mockResolvedValue(undefined),
}));

// Route-level LIST-01 tests over real HTTP (supertest). The session is minted the
// honest way — request-otp -> verify-otp — so requireAuth exercises its full path.
const app = createApp();

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const email = `uploads-route-test-${suffix}@lnmiit.ac.in`;
const usedEmails = [email];

// Cookies are cached per email: a second request-otp for the same address hits the
// 60s Postgres resend cooldown (by design), so tests that share an email share the
// session minted on first use.
const cookieCache = new Map<string, string>();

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

afterAll(async () => {
  // Child-first cleanup (foundation.db.test.ts discipline).
  await prisma.otpCode.deleteMany({ where: { email: { in: usedEmails } } });
  await prisma.refreshToken.deleteMany({
    where: { user: { email: { in: usedEmails } } },
  });
  await prisma.user.deleteMany({ where: { email: { in: usedEmails } } });
  await prisma.$disconnect();
});

describe("POST /api/uploads/signature", () => {
  it("returns 401 UNAUTHORIZED without a session cookie", async () => {
    const res = await request(app).post("/api/uploads/signature");
    expect(res.status).toBe(401);
    const body = errorResponseSchema.parse(res.body);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("returns 200 with a Zod-valid scoped signature payload behind requireAuth", async () => {
    const cookie = await signIn(email);
    const res = await request(app)
      .post("/api/uploads/signature")
      .set("Cookie", cookie);
    expect(res.status).toBe(200);

    const body = uploadSignatureResponseSchema.parse(res.body);
    expect(body.folder).toBe("listings"); // server-chosen scope, never a client field
    expect(new Set(body.allowedFormats)).toEqual(
      new Set(["jpg", "jpeg", "png", "webp"]),
    );
    expect(body.timestamp).toBeGreaterThan(Date.now() / 1000 - 60);
    expect(body.signature.length).toBeGreaterThan(0);
    expect(body.uploadUrl.startsWith("https://api.cloudinary.com/v1_1/")).toBe(
      true,
    );

    // The per-user cap seam fired with the authenticated caller's id (T-03-03).
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(vi.mocked(limitUploadSign)).toHaveBeenCalledWith(user.id);
  });

  it("never leaks the API secret — structurally absent from every response body (T-03-05)", async () => {
    const cookie = await signIn(email);
    const res = await request(app)
      .post("/api/uploads/signature")
      .set("Cookie", cookie);
    expect(res.status).toBe(200);
    const secret = process.env.CLOUDINARY_API_SECRET;
    expect(secret).toBeTruthy(); // the fixture .env must supply it for this assertion to mean anything
    expect(JSON.stringify(res.body)).not.toContain(secret);
  });
});
