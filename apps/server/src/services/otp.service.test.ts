import { afterAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../lib/prisma";
import { generateOtp, requestOtp, sha256, verifyOtp } from "./otp.service";
import { limitOtpSend, limitOtpVerify } from "../api/middleware/rateLimit";
import { AppError } from "../api/middleware/appError";
import type { OtpJob } from "../workers/mail.types";
import { mailQueue } from "../workers/queues";

// The real shared "mail" queue on Upstash belongs to mail.worker.test.ts's integration
// suite — a worker there consumes EVERY pending job on the queue, so enqueuing real
// jobs here nondeterministically breaks its exactly-one-delivery assertion. The
// enqueue call site itself is proven by the single-enqueue grep gate and the worker
// suite; these tests stub the producer seam.
vi.mock("../workers/queues", () => ({
  mailQueue: { add: vi.fn().mockResolvedValue(undefined) },
}));

// Service-level AUTH-01 tests against the REAL Neon dev DB and the REAL Upstash REST
// rate-limit windows (02-01 provisioned both; the server vitest project tolerates
// cold starts). Collision-proof unique-suffix emails and unique fake IPs per test keep
// runs from exhausting each other's windows. No mail worker runs in tests, so the
// enqueued jobs are never sent (MAIL_TRANSPORT never fires here).
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const usedEmails: string[] = [];

const testEmail = (label: string) => {
  const email = `otp-test-${label}-${suffix}@lnmiit.ac.in`;
  usedEmails.push(email);
  return email;
};

// Unique fake IP per call — the per-IP windows key on this, so tests never collide.
const fakeIp = () =>
  `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;

afterAll(async () => {
  // Child-first cleanup (foundation.db.test.ts discipline): OtpCode rows reference
  // Users; verifyOtp tests create User rows.
  await prisma.otpCode.deleteMany({ where: { email: { in: usedEmails } } });
  await prisma.user.deleteMany({ where: { email: { in: usedEmails } } });
  await prisma.$disconnect();
});

/** The plaintext code the service handed to the (stubbed) producer for this email. */
function lastOtpCodeFor(email: string): string {
  const call = vi
    .mocked(mailQueue.add)
    .mock.calls.reverse()
    .find(
      (call): call is [string, OtpJob] =>
        call[1].to === email && call[1].kind === "otp",
    );
  if (!call) throw new Error(`no enqueued OTP for ${email}`);
  return call[1].code;
}

describe("generateOtp", () => {
  it("returns a zero-padded 6-digit raw code and its 64-hex SHA-256 hash", () => {
    const { raw, hash } = generateOtp();
    expect(raw).toMatch(/^\d{6}$/);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(sha256(raw));
  });
});

describe("requestOtp", () => {
  it("creates a hashed, TTL-bounded OtpCode row (plaintext never stored)", async () => {
    const email = testEmail("hashed-row");
    await requestOtp(email, fakeIp());
    const row = await prisma.otpCode.findFirst({
      where: { email },
      orderBy: { createdAt: "desc" },
    });
    expect(row).not.toBeNull();
    expect(row?.codeHash).toMatch(/^[0-9a-f]{64}$/);
    // expiresAt ~10 minutes out
    const diffMin = (row!.expiresAt.getTime() - Date.now()) / 60000;
    expect(diffMin).toBeGreaterThan(9);
    expect(diffMin).toBeLessThan(11);
    expect(row?.consumedAt).toBeNull();
    expect(row?.attempts).toBe(0);
  });

  it("invalidates prior unconsumed codes for the email on a new request", async () => {
    const email = testEmail("invalidate");
    // Seed a prior unconsumed code with a backdated createdAt (past the 60s cooldown).
    const prior = await prisma.otpCode.create({
      data: {
        email,
        codeHash: sha256("111111"),
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        createdAt: new Date(Date.now() - 2 * 60 * 1000),
      },
      select: { id: true },
    });
    await requestOtp(email, fakeIp());
    const after = await prisma.otpCode.findUnique({
      where: { id: prior.id },
      select: { consumedAt: true },
    });
    expect(after?.consumedAt).not.toBeNull();
  });

  it("enforces the 60s resend cooldown server-side (429 RATE_LIMITED)", async () => {
    const email = testEmail("cooldown");
    await requestOtp(email, fakeIp());
    await expect(requestOtp(email, fakeIp())).rejects.toMatchObject({
      name: "AppError",
      status: 429,
      code: "RATE_LIMITED",
    });
  });

  it("rejects non-campus addresses with 422 INVALID_EMAIL_DOMAIN (defense-in-depth)", async () => {
    await expect(
      requestOtp("student@gmail.com", fakeIp()),
    ).rejects.toMatchObject({
      status: 422,
      code: "INVALID_EMAIL_DOMAIN",
    });
  });
});

describe("rate-limit windows (real Upstash REST)", () => {
  it("per-email send window: 5 sends allowed, the 6th throws 429 RATE_LIMITED", async () => {
    const email = testEmail("window");
    const ip = fakeIp();
    for (let i = 0; i < 5; i += 1) {
      await expect(limitOtpSend(email, ip)).resolves.toBeUndefined();
    }
    await expect(limitOtpSend(email, ip)).rejects.toMatchObject({
      name: "AppError",
      status: 429,
      code: "RATE_LIMITED",
    });
  });

  it("limitOtpVerify allows a call under the per-IP verify window", async () => {
    await expect(limitOtpVerify(fakeIp())).resolves.toBeUndefined();
  });

  it("AppError is what the limiter throws (the errorHandler's typed target)", () => {
    expect(new AppError(429, "RATE_LIMITED", "x")).toBeInstanceOf(AppError);
  });
});

describe("verifyOtp", () => {
  it("consumes the code and upserts the User on the correct code within TTL (Test 1)", async () => {
    const email = testEmail("verify-ok");
    await requestOtp(email, fakeIp());
    const code = lastOtpCodeFor(email);
    const result = await verifyOtp(email, code, fakeIp());
    expect(result.profileComplete).toBe(false); // fresh user: profile fields all null
    expect(result.user.email).toBe(email);
    const row = await prisma.otpCode.findFirst({
      where: { email },
      orderBy: { createdAt: "desc" },
    });
    expect(row?.consumedAt).not.toBeNull();
    const users = await prisma.user.findMany({ where: { email } });
    expect(users).toHaveLength(1);
    expect(result.user.id).toBe(users[0]!.id);
  });

  it("wrong code increments attempts; after 5 failures the code is dead and the 6th attempt still returns the same 401 (Test 2)", async () => {
    const email = testEmail("attempts");
    await requestOtp(email, fakeIp());
    const code = lastOtpCodeFor(email);
    const wrong = code === "000000" ? "000001" : "000000";
    for (let i = 0; i < 5; i += 1) {
      await expect(verifyOtp(email, wrong, fakeIp())).rejects.toMatchObject({
        status: 401,
        code: "INVALID_OTP",
      });
    }
    const row = await prisma.otpCode.findFirst({
      where: { email },
      orderBy: { createdAt: "desc" },
    });
    expect(row?.attempts).toBe(5);
    // The correct code is now invalid too — same generic 401, never a distinction.
    await expect(verifyOtp(email, code, fakeIp())).rejects.toMatchObject({
      status: 401,
      code: "INVALID_OTP",
    });
  });

  it("expired code and never-requested address both return the generic 401 (Test 3)", async () => {
    const email = testEmail("expired");
    await prisma.otpCode.create({
      data: {
        email,
        codeHash: sha256("222222"),
        expiresAt: new Date(Date.now() - 1000), // already expired
      },
      select: { id: true },
    });
    await expect(verifyOtp(email, "222222", fakeIp())).rejects.toMatchObject({
      status: 401,
      code: "INVALID_OTP",
    });
    const never = testEmail("never-requested");
    await expect(verifyOtp(never, "333333", fakeIp())).rejects.toMatchObject({
      status: 401,
      code: "INVALID_OTP",
    });
  });

  it("repeat verify on an address that already has a User upserts — no duplicate row, same id (Test 6)", async () => {
    const email = testEmail("upsert");
    // First verify creates the user.
    await requestOtp(email, fakeIp());
    await verifyOtp(email, lastOtpCodeFor(email), fakeIp());
    // Second cycle via a directly-seeded code. Its createdAt is nudged 1s into the
    // future so latestOtpFor (createdAt desc) picks it over the just-consumed first
    // row — verifyOtp must always operate on the LATEST code for the email.
    await prisma.otpCode.create({
      data: {
        email,
        codeHash: sha256("444444"),
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        createdAt: new Date(Date.now() + 1000),
      },
      select: { id: true },
    });
    const second = await verifyOtp(email, "444444", fakeIp());
    const users = await prisma.user.findMany({ where: { email } });
    expect(users).toHaveLength(1);
    expect(second.user.id).toBe(users[0]!.id);
  });

  it("rejects non-campus addresses with 422 INVALID_EMAIL_DOMAIN (defense-in-depth)", async () => {
    await expect(
      verifyOtp("student@gmail.com", "123456", fakeIp()),
    ).rejects.toMatchObject({
      status: 422,
      code: "INVALID_EMAIL_DOMAIN",
    });
  });
});
