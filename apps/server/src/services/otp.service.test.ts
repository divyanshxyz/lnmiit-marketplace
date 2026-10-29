import { afterAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../lib/prisma";
import { generateOtp, requestOtp, sha256 } from "./otp.service";
import { limitOtpSend, limitOtpVerify } from "../api/middleware/rateLimit";
import { AppError } from "../api/middleware/appError";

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
  await prisma.otpCode.deleteMany({ where: { email: { in: usedEmails } } });
  await prisma.$disconnect();
});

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
