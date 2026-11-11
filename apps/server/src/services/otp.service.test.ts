import { afterAll, describe, expect, it, vi } from "vitest";
import { CAMPUS_GATE_COPY } from "@lnm/shared";
import { prisma } from "../lib/prisma";
import {
  BANNED_OTP_COPY,
  generateOtp,
  requestOtp,
  sha256,
  verifyOtp,
} from "./otp.service";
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

// The env seam is mocked per the house seam-stub pattern (06-03): the REAL parsed
// .env object spreads first (so the rate-limit seam's caps stay live), and
// ADMIN_EMAILS becomes a getter over a hoisted holder the role-stamp cases mutate.
// Default [] keeps every pre-existing case on the inert-allowlist path.
const envMock = vi.hoisted(() => ({ allowlist: [] as string[] }));
vi.mock("../config/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config/env")>();
  return {
    env: {
      ...actual.env,
      get ADMIN_EMAILS() {
        return envMock.allowlist;
      },
    },
  };
});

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

// Branch-subdomain variant of testEmail (GATE-01 widening): same unique-suffix
// collision discipline, but on a branch domain — the address shape the widened
// gate must admit end-to-end.
const testBranchEmail = (label: string) => {
  const email = `otp-test-${label}-${suffix}@cse.lnmiit.ac.in`;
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
      message: CAMPUS_GATE_COPY, // D-03: door 1 pins the ONE shared gate copy (imported, never re-typed)
    });
  });

  it("admits a branch-subdomain address through the request door (the GATE-01 widening)", async () => {
    const email = testBranchEmail("branch-request");
    await expect(requestOtp(email, fakeIp())).resolves.toMatchObject({
      message: expect.stringContaining("on its way"),
    });
    // The widened gate feeds the normal state machine: the hashed row exists.
    const row = await prisma.otpCode.findFirst({
      where: { email },
      orderBy: { createdAt: "desc" },
    });
    expect(row).not.toBeNull();
    expect(row?.consumedAt).toBeNull();
  });

  it("admits a mixed-case branch-subdomain address — canonicalized, then accepted (CR-01 at the widened door)", async () => {
    const canonical = testBranchEmail("branch-mixed");
    // Byte-mixed variant whose lowercase reproduction is exactly the canonical
    // fixture — storage must land under the canonical address, never the raw casing.
    const mixedCase = `Otp-Test-branch-mixed-${suffix}@CSE.Lnmiit.Ac.In`;
    await expect(requestOtp(mixedCase, fakeIp())).resolves.toMatchObject({
      message: expect.stringContaining("on its way"),
    });
    const row = await prisma.otpCode.findFirst({
      where: { email: canonical },
      orderBy: { createdAt: "desc" },
    });
    expect(row).not.toBeNull();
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
      message: CAMPUS_GATE_COPY, // D-03: door 2 pins the ONE shared gate copy (imported, never re-typed)
    });
  });

  it("admits a branch-subdomain address through the verify door (the GATE-01 widening)", async () => {
    const email = testBranchEmail("branch-verify");
    await requestOtp(email, fakeIp());
    const result = await verifyOtp(email, lastOtpCodeFor(email), fakeIp());
    expect(result.user.email).toBe(email);
    expect(result.profileComplete).toBe(false);
  });
});

// D-12 ban gates (06-03, T-06-07): a ban holds at BOTH OTP doors. Door 1 refuses
// codes; door 2 (Pitfall 1 — the load-bearing one) refuses sessions even for a code
// requested inside the 10-minute pre-ban window.
describe("banned-email OTP gates (06-03 D-12)", () => {
  it("request-otp for a banned email: 403 ACCOUNT_SUSPENDED with the fixed copy, NO OtpCode row, no mail job", async () => {
    const email = testEmail("banned-req");
    await prisma.user.create({
      data: { email, bannedAt: new Date() },
      select: { id: true },
    });
    await expect(requestOtp(email, fakeIp())).rejects.toMatchObject({
      status: 403,
      code: "ACCOUNT_SUSPENDED",
      message: BANNED_OTP_COPY, // byte-equality: fixed constant, no interpolation (T-06-08)
    });
    // The gate sits BEFORE any OtpCode row or mail job — a banned email can never
    // receive a code.
    expect(await prisma.otpCode.count({ where: { email } })).toBe(0);
    expect(
      vi
        .mocked(mailQueue.add)
        .mock.calls.some(
          (call): call is [string, OtpJob] =>
            call[1].to === email && call[1].kind === "otp",
        ),
    ).toBe(false);
  });

  it("verify-otp for a banned user with a CORRECT pre-ban code: 403 ACCOUNT_SUSPENDED, tokenVersion unchanged, no user payload (Pitfall 1 closed)", async () => {
    const email = testEmail("banned-verify");
    // The exact bypass window: the code is requested while the account is (not yet)
    // banned, the ban lands, THEN the code is verified.
    await requestOtp(email, fakeIp());
    await prisma.user.create({
      data: { email, bannedAt: new Date(), tokenVersion: 4 },
      select: { id: true },
    });
    const code = lastOtpCodeFor(email);
    // The service returns a THROW, never a user payload — issueSession is never
    // reached, so no session can be minted from the bumped-tokenVersion row.
    await expect(verifyOtp(email, code, fakeIp())).rejects.toMatchObject({
      status: 403,
      code: "ACCOUNT_SUSPENDED",
      message: BANNED_OTP_COPY,
    });
    // The upsert's empty update left the banned (incremented) tokenVersion in the DB.
    const row = await prisma.user.findFirst({
      where: { email },
      select: { tokenVersion: true },
    });
    expect(row?.tokenVersion).toBe(4);
    // The consume transaction STOOD (the gate sits after it, by design — a banned
    // user burning one code is harmless).
    const otp = await prisma.otpCode.findFirst({
      where: { email },
      orderBy: { createdAt: "desc" },
    });
    expect(otp?.consumedAt).not.toBeNull();
  });

  it("a NON-banned user still verifies end-to-end — the gate never fires on the happy path", async () => {
    const email = testEmail("gate-happy");
    await requestOtp(email, fakeIp());
    const result = await verifyOtp(email, lastOtpCodeFor(email), fakeIp());
    expect(result.user.email).toBe(email);
    expect(result.user.tokenVersion).toBe(0);
  });
});

// CR-01 gap closure (verification gap 1): the D-12 ban gates above are pinned only
// for byte-identical emails — a banned row stored lowercase plus a single uppercased
// character in the request missed BOTH doors (door 1 mailed a code, door 2's upsert
// create branch minted a fresh bannedAt:null row and the gate read THAT clean row).
// These cases pin the adversarial flow end-to-end: service-entry canonicalization
// routes every email-keyed statement through the lowercase value.
describe("banned-email casing discipline (CR-01 gap closure)", () => {
  // Mixed variant of a canonical (unique-suffix) email: first character uppercased.
  const mixed = (email: string) =>
    email.charAt(0).toUpperCase() + email.slice(1);

  it("door 1 — a mixed-case request of a banned address: 403 ACCOUNT_SUSPENDED with the fixed copy, NO OtpCode row under the canonical email, no enqueued otp job", async () => {
    const canonical = testEmail("casing-d1");
    await prisma.user.create({
      data: { email: canonical, bannedAt: new Date() },
      select: { id: true },
    });
    await expect(requestOtp(mixed(canonical), fakeIp())).rejects.toMatchObject({
      status: 403,
      code: "ACCOUNT_SUSPENDED",
      message: BANNED_OTP_COPY, // byte-equality: T-06-08 copy preserved (the fix widens which requests hit the gate, never the copy)
    });
    expect(await prisma.otpCode.count({ where: { email: canonical } })).toBe(0);
    expect(
      vi
        .mocked(mailQueue.add)
        .mock.calls.some(
          (call): call is [string, OtpJob] =>
            call[1].to === canonical && call[1].kind === "otp",
        ),
    ).toBe(false);
  });

  it("door 2 — the full adversarial flow: mixed-case verify of a banned address with a valid pre-ban code is refused BEFORE session issuance and creates NO second User row", async () => {
    const canonical = testEmail("casing-d2");
    // Mint the code inside the pre-ban window (requestOtp succeeds while clean).
    await requestOtp(canonical, fakeIp());
    const code = lastOtpCodeFor(canonical);
    await prisma.user.create({
      data: { email: canonical, bannedAt: new Date(), tokenVersion: 4 },
      select: { id: true },
    });
    await expect(
      verifyOtp(mixed(canonical), code, fakeIp()),
    ).rejects.toMatchObject({
      status: 403,
      code: "ACCOUNT_SUSPENDED",
      message: BANNED_OTP_COPY,
    });
    // The canonical where-clause found the BANNED row — no fresh bannedAt:null row
    // was minted by the upsert's create branch.
    expect(await prisma.user.count({ where: { email: canonical } })).toBe(1);
    expect(
      await prisma.user.count({ where: { email: mixed(canonical) } }),
    ).toBe(0);
    const row = await prisma.user.findFirst({
      where: { email: canonical },
      select: { tokenVersion: true },
    });
    expect(row?.tokenVersion).toBe(4); // unchanged — the empty update never touched it
  });

  it("happy-path storage — a NON-banned mixed-case request stores everything under the canonical email: one account, no casing-shadow duplicate", async () => {
    const canonical = testEmail("casing-happy");
    await requestOtp(mixed(canonical), fakeIp());
    expect(await prisma.otpCode.count({ where: { email: canonical } })).toBe(1);
    const result = await verifyOtp(
      mixed(canonical),
      lastOtpCodeFor(canonical),
      fakeIp(),
    );
    expect(result.user.email).toBe(canonical);
    expect(await prisma.user.count({ where: { email: canonical } })).toBe(1);
    expect(
      await prisma.user.count({ where: { email: mixed(canonical) } }),
    ).toBe(0);
  });
});

// D-01 pairing (Pitfall 8, 06-03): the verifyOtp upsert consults the ADMIN_EMAILS
// allowlist — promote-only; demotion is the boot sync's job.
describe("verifyOtp allowlist role stamp (06-03 D-01/Pitfall 8)", () => {
  it("first correct OTP entry creates an allowlisted email as ADMIN; a repeat verify keeps ADMIN — no restart needed", async () => {
    const email = testEmail("stamp-admin");
    envMock.allowlist = [email];
    await requestOtp(email, fakeIp());
    const first = await verifyOtp(email, lastOtpCodeFor(email), fakeIp());
    expect(first.user.role).toBe("ADMIN");
    // Repeat verify via a directly-seeded newer code (the upsert-test idiom): the
    // promote-only stamp is idempotent — never a demotion, never a duplicate.
    await prisma.otpCode.create({
      data: {
        email,
        codeHash: sha256("555555"),
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        createdAt: new Date(Date.now() + 1000),
      },
      select: { id: true },
    });
    const second = await verifyOtp(email, "555555", fakeIp());
    expect(second.user.role).toBe("ADMIN");
    envMock.allowlist = [];
  });

  it("a non-allowlisted email verifies to STUDENT (schema default; verify time never demotes)", async () => {
    envMock.allowlist = []; // empty allowlist — the shipped inert default
    const email = testEmail("stamp-student");
    await requestOtp(email, fakeIp());
    const result = await verifyOtp(email, lastOtpCodeFor(email), fakeIp());
    expect(result.user.role).toBe("STUDENT");
  });

  it("stamps ADMIN through a BRANCH-DOMAIN allowlist entry (the GATE-04 OTP door)", async () => {
    const email = testBranchEmail("stamp-branch-admin");
    // Directly-seeded code (the upsert-test idiom) instead of a requestOtp round-trip:
    // the pin targets the verifyOtp upsert's allowlist consultation, so no send-path
    // budget is spent on the shared Upstash window.
    await prisma.otpCode.create({
      data: {
        email,
        codeHash: sha256("666666"),
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
      select: { id: true },
    });
    // Exact-match includes() over the allowlist — the branch-domain entry (legal since
    // the D-08 refine) matches only the canonical address; no normalization here.
    envMock.allowlist = [email];
    const result = await verifyOtp(email, "666666", fakeIp());
    expect(result.user.role).toBe("ADMIN");
    envMock.allowlist = []; // restore the inert default (the stamp-admin case's discipline)
  });
});
