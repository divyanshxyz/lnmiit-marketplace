import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  errorResponseSchema,
  openReportStateSchema,
  reportAckSchema,
} from "@lnm/shared";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import { AppError } from "../middleware/appError";
import { limitReport } from "../../api/middleware/rateLimit";
import type { OtpJob } from "../../workers/mail.types";
import { mailQueue } from "../../workers/queues";

// Route-level SAFE-01 tests (06-01) over real HTTP (supertest) with real OTP sessions —
// the chats.routes.test.ts idiom. The isolation seams (02-03 contract): the producer
// seam (the real shared "mail" queue belongs to the worker suite) and the rateLimit
// seam (route tests share one loopback identity; real windows are exercised per-call
// elsewhere — the 429 path here overrides the mock to throw the service's exact
// AppError). The factory carries EVERY limiter the transitive createApp() imports
// touch — a missing named export fails the mock at load (limitReport joins the list).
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
const reporterEmail = `reports-route-${suffix}@lnmiit.ac.in`;
let reporterId: string;
let cookie: string;

// Polymorphic targets are free strings (no FK) — unique per run so no leftover row
// from a crashed earlier run can satisfy these lookups.
const happyListingTarget = `reports-route-listing-${suffix}`;
const dupeTarget = `reports-route-dupe-${suffix}`;
const unknownTarget = `reports-route-none-${suffix}`;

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
  const reporter = await prisma.user.create({
    data: { email: reporterEmail },
    select: { id: true },
  });
  reporterId = reporter.id;
  cookie = await signIn(reporterEmail);
});

afterAll(async () => {
  // Reporter-guarded child-first cleanup (01-REVIEW CRITICAL CR-01): a failed beforeAll
  // must never wipe the shared Neon dev branch. Reports go first (Report → User FK is
  // RESTRICT), then the OTP-flow rows, then the fixture user.
  if (reporterId) {
    await prisma.report.deleteMany({ where: { reporterId } });
  }
  await prisma.otpCode.deleteMany({ where: { email: reporterEmail } });
  await prisma.refreshToken.deleteMany({
    where: { user: { email: reporterEmail } },
  });
  await prisma.user.deleteMany({ where: { email: reporterEmail } });
  await prisma.$disconnect();
});

/** Live OPEN rows the reporter holds for one (targetType, targetId) pair. */
function countOpen(targetType: string, targetId: string) {
  return prisma.report.count({
    where: { reporterId: reporterId!, targetType, targetId, status: "OPEN" },
  });
}

describe("POST /api/reports — submission gate (SAFE-01/D-07)", () => {
  it("answers 401 UNAUTHORIZED for a visitor — never a report row (D-07 members-only)", async () => {
    const res = await request(app).post("/api/reports").send({
      targetType: "LISTING",
      targetId: happyListingTarget,
      reason: "SCAM_FRAUD",
    });
    expect(res.status).toBe(401);
    expect(errorResponseSchema.parse(res.body).error.code).toBe("UNAUTHORIZED");
    expect(await countOpen("LISTING", happyListingTarget)).toBe(0);
  });

  it("persists an OPEN row for an authenticated member and answers the shared ack shape", async () => {
    const res = await request(app)
      .post("/api/reports")
      .set("Cookie", cookie)
      .send({
        targetType: "LISTING",
        targetId: happyListingTarget,
        reason: "SCAM_FRAUD",
        detail: "seller asked for UPI outside the app",
      });
    expect(res.status).toBe(200);
    expect(reportAckSchema.parse(res.body)).toEqual({ ok: true });
    // The wire 200 really landed a status-OPEN row on Neon.
    expect(await countOpen("LISTING", happyListingTarget)).toBe(1);
  });

  it("reads back the server-reported open state for the caller's own target (the Reported trigger)", async () => {
    const res = await request(app)
      .get("/api/reports/state")
      .query({ targetType: "LISTING", targetId: happyListingTarget })
      .set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(openReportStateSchema.parse(res.body)).toEqual({ open: true });
  });

  it("answers 422 VALIDATION_ERROR for an off-enum reason, an empty targetId, and a detail over the 1000-char cap", async () => {
    for (const body of [
      { targetType: "LISTING", targetId: happyListingTarget, reason: "VIBES" },
      { targetType: "LISTING", targetId: "", reason: "SPAM" },
      {
        targetType: "LISTING",
        targetId: happyListingTarget,
        reason: "SPAM",
        detail: "x".repeat(1001),
      },
    ]) {
      const res = await request(app)
        .post("/api/reports")
        .set("Cookie", cookie)
        .send(body);
      expect(res.status).toBe(422);
      expect(errorResponseSchema.parse(res.body).error.code).toBe(
        "VALIDATION_ERROR",
      );
    }
  });

  it("collapses a duplicate submission while the case is OPEN into idempotent success — still exactly one OPEN row (D-08 wire net)", async () => {
    const first = await request(app)
      .post("/api/reports")
      .set("Cookie", cookie)
      .send({ targetType: "USER", targetId: dupeTarget, reason: "HARASSMENT" });
    expect(first.status).toBe(200);
    const second = await request(app)
      .post("/api/reports")
      .set("Cookie", cookie)
      .send({ targetType: "USER", targetId: dupeTarget, reason: "HARASSMENT" });
    expect(second.status).toBe(200);
    expect(reportAckSchema.parse(second.body)).toEqual({ ok: true });
    expect(await countOpen("USER", dupeTarget)).toBe(1);
    const state = await request(app)
      .get("/api/reports/state")
      .query({ targetType: "USER", targetId: dupeTarget })
      .set("Cookie", cookie);
    expect(openReportStateSchema.parse(state.body)).toEqual({ open: true });
  });

  it("answers 429 RATE_LIMITED with the exact UI-SPEC copy when the report window is exhausted (T-06-01)", async () => {
    vi.mocked(limitReport).mockRejectedValueOnce(
      new AppError(
        429,
        "RATE_LIMITED",
        "You're reporting too quickly. Try again in a moment.",
      ),
    );
    const res = await request(app)
      .post("/api/reports")
      .set("Cookie", cookie)
      .send({
        targetType: "LISTING",
        targetId: `reports-route-capped-${suffix}`,
        reason: "SPAM",
      });
    expect(res.status).toBe(429);
    const body = errorResponseSchema.parse(res.body);
    expect(body.error.code).toBe("RATE_LIMITED");
    expect(body.error.message).toBe(
      "You're reporting too quickly. Try again in a moment.",
    );
  });
});

describe("GET /api/reports/state — open-state read (SAFE-01)", () => {
  it("answers { open: false } for a target the caller never reported", async () => {
    const res = await request(app)
      .get("/api/reports/state")
      .query({ targetType: "LISTING", targetId: unknownTarget })
      .set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(openReportStateSchema.parse(res.body)).toEqual({ open: false });
  });

  it("requires auth — a visitor's state probe answers 401 UNAUTHORIZED", async () => {
    const res = await request(app)
      .get("/api/reports/state")
      .query({ targetType: "LISTING", targetId: unknownTarget });
    expect(res.status).toBe(401);
    expect(errorResponseSchema.parse(res.body).error.code).toBe("UNAUTHORIZED");
  });
});
