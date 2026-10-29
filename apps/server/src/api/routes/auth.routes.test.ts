import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import { errorResponseSchema, requestOtpResponseSchema } from "@lnm/shared";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";

// Same isolation rule as otp.service.test.ts: the real shared "mail" queue is owned by
// the worker integration suite — stub the producer seam here.
vi.mock("../../workers/queues", () => ({
  mailQueue: { add: vi.fn().mockResolvedValue(undefined) },
}));

// Route-level AUTH-01 tests over real HTTP (supertest, echo.routes.test.ts harness
// shape). Hits the real service stack: Neon (OtpCode rows), the 02-02 mail queue, and
// the real Upstash REST rate-limit windows with collision-proof unique per-test emails
// so runs never exhaust each other's windows.
const app = createApp();

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const campusEmail = `route-test-${suffix}@lnmiit.ac.in`;
const otherCampusEmail = `route-test-other-${suffix}@lnmiit.ac.in`;

// The exact UI-SPEC success copy (email is the caller's own input — it reveals
// nothing about registration status).
const template = (email: string) =>
  `If ${email} is an @lnmiit.ac.in address, a 6-digit code is on its way. It expires in 10 minutes.`;

afterAll(async () => {
  await prisma.otpCode.deleteMany({
    where: { email: { in: [campusEmail, otherCampusEmail] } },
  });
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
