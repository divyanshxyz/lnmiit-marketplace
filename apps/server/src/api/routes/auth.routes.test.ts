import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  errorResponseSchema,
  requestOtpResponseSchema,
  sessionResponseSchema,
} from "@lnm/shared";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import { mailQueue } from "../../workers/queues";

// Same isolation rule as otp.service.test.ts: the real shared "mail" queue is owned by
// the worker integration suite — stub the producer seam here.
vi.mock("../../workers/queues", () => ({
  mailQueue: { add: vi.fn().mockResolvedValue(undefined) },
}));

// Route tests all arrive from one loopback IP, so the real per-IP send windows
// (30/hour) exhaust across repeated runs within the hour. The real Upstash windows
// are exercised with unique per-call fake IPs in otp.service.test.ts; here the
// limiter seam is stubbed so route-level wire shapes stay deterministic.
vi.mock("../../api/middleware/rateLimit", () => ({
  limitOtpSend: vi.fn().mockResolvedValue(undefined),
  limitOtpVerify: vi.fn().mockResolvedValue(undefined),
}));

// Route-level AUTH-01 tests over real HTTP (supertest, echo.routes.test.ts harness
// shape). Hits the real service stack: Neon (OtpCode rows), the 02-02 mail queue, and
// the real Upstash REST rate-limit windows with collision-proof unique per-test emails
// so runs never exhaust each other's windows.
const app = createApp();

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const campusEmail = `route-test-${suffix}@lnmiit.ac.in`;
const otherCampusEmail = `route-test-other-${suffix}@lnmiit.ac.in`;
const usedEmails = [campusEmail, otherCampusEmail];
const addEmail = (email: string) => {
  if (!usedEmails.includes(email)) usedEmails.push(email);
  return email;
};

/** The plaintext code the service handed to the (stubbed) producer for this email. */
function lastOtpCodeFor(email: string): string {
  const call = vi
    .mocked(mailQueue.add)
    .mock.calls.reverse()
    .find(([, payload]) => payload.to === email);
  if (!call) throw new Error(`no enqueued OTP for ${email}`);
  return call[1].code;
}

// The exact UI-SPEC success copy (email is the caller's own input — it reveals
// nothing about registration status).
const template = (email: string) =>
  `If ${email} is an @lnmiit.ac.in address, a 6-digit code is on its way. It expires in 10 minutes.`;

afterAll(async () => {
  // Child-first cleanup: OtpCode rows reference Users.
  await prisma.otpCode.deleteMany({ where: { email: { in: usedEmails } } });
  await prisma.user.deleteMany({ where: { email: { in: usedEmails } } });
  await prisma.$disconnect();
});

describe("POST /api/auth/request-otp", () => {
  it("returns 422 VALIDATION_ERROR for a non-campus email (schema refine at the edge)", async () => {
    const res = await request(app)
      .post("/api/auth/request-otp")
      .send({ email: "student@gmail.com" });
    expect(res.status).toBe(422);
    const body = errorResponseSchema.parse(res.body);
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });

  it("returns 200 with the exact non-enumerable copy for a campus email", async () => {
    const res = await request(app)
      .post("/api/auth/request-otp")
      .send({ email: campusEmail });
    expect(res.status).toBe(200);
    const body = requestOtpResponseSchema.parse(res.body);
    expect(body.message).toBe(template(campusEmail));
  });

  it("is byte-identical (modulo the caller's own email) across two different addresses", async () => {
    const res = await request(app)
      .post("/api/auth/request-otp")
      .send({ email: otherCampusEmail });
    expect(res.status).toBe(200);
    const body = requestOtpResponseSchema.parse(res.body);
    // Normalizing out the caller-supplied email must leave byte-identical copy —
    // no response may branch on registration status (plan prohibition).
    expect(body.message).toBe(template(otherCampusEmail));
    expect(body.message.replaceAll(otherCampusEmail, "<email>")).toBe(
      template(campusEmail).replaceAll(campusEmail, "<email>"),
    );
  });
});

describe("POST /api/auth/verify-otp", () => {
  it("returns 200 with the shared session shape and consumes the code on the correct OTP (Test 1)", async () => {
    const email = addEmail(`route-verify-ok-${suffix}@lnmiit.ac.in`);
    await request(app).post("/api/auth/request-otp").send({ email });
    const code = lastOtpCodeFor(email);
    const res = await request(app)
      .post("/api/auth/verify-otp")
      .send({ email, code });
    expect(res.status).toBe(200);
    const body = sessionResponseSchema.parse(res.body);
    expect(body.user.email).toBe(email);
    expect(body.profileComplete).toBe(false);
    const row = await prisma.otpCode.findFirst({
      where: { email },
      orderBy: { createdAt: "desc" },
    });
    expect(row?.consumedAt).not.toBeNull();
  });

  it("wrong, expired, and never-requested all return the field-for-field identical 401 body (Test 4)", async () => {
    // wrong code (a real, unconsumed row exists)
    const wrongEmail = addEmail(`route-verify-wrong-${suffix}@lnmiit.ac.in`);
    await request(app)
      .post("/api/auth/request-otp")
      .send({ email: wrongEmail });
    const wrongRes = await request(app)
      .post("/api/auth/verify-otp")
      .send({ email: wrongEmail, code: "000000" });
    // expired code (seeded directly, already past TTL)
    const expiredEmail = addEmail(
      `route-verify-expired-${suffix}@lnmiit.ac.in`,
    );
    const { createHash } = await import("node:crypto");
    await prisma.otpCode.create({
      data: {
        email: expiredEmail,
        codeHash: createHash("sha256").update("222222").digest("hex"),
        expiresAt: new Date(Date.now() - 1000),
      },
    });
    const expiredRes = await request(app)
      .post("/api/auth/verify-otp")
      .send({ email: expiredEmail, code: "222222" });
    // never-requested address
    const neverEmail = addEmail(`route-verify-never-${suffix}@lnmiit.ac.in`);
    const neverRes = await request(app)
      .post("/api/auth/verify-otp")
      .send({ email: neverEmail, code: "333333" });

    for (const res of [wrongRes, expiredRes, neverRes]) {
      expect(res.status).toBe(401);
    }
    // Field-for-field identical through the shared error contract.
    const bodies = [wrongRes, expiredRes, neverRes].map((r) =>
      errorResponseSchema.parse(r.body),
    );
    expect(bodies[0]).toEqual(bodies[1]);
    expect(bodies[1]).toEqual(bodies[2]);
    expect(bodies[0].error.code).toBe("INVALID_OTP");
  });

  it("request-otp success copy is byte-identical for an address with a User row vs one that never will (Test 5)", async () => {
    const withUser = addEmail(`route-enum-with-user-${suffix}@lnmiit.ac.in`);
    const withoutUser = addEmail(`route-enum-no-user-${suffix}@lnmiit.ac.in`);
    await prisma.user.create({ data: { email: withUser } }); // registered directly
    const resA = await request(app)
      .post("/api/auth/request-otp")
      .send({ email: withUser });
    const resB = await request(app)
      .post("/api/auth/request-otp")
      .send({ email: withoutUser });
    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    // The copy interpolates the caller-supplied email (UI-SPEC), so byte-identity is
    // asserted with each body's own email normalized out — what must not vary is
    // anything the SERVER knows about registration status.
    const norm = (text: string, email: string) =>
      text.replaceAll(email, "<email>");
    expect(norm(resA.text, withUser)).toBe(norm(resB.text, withoutUser));
    expect(norm(resA.text, withUser)).toBe(
      norm(JSON.stringify({ message: template(withUser) }), withUser),
    );
  });
});
