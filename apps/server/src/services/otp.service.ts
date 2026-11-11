import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { CAMPUS_GATE_COPY, isCampusEmail } from "@lnm/shared";
import { env } from "../config/env";
import { prisma } from "../lib/prisma";
import { mailQueue } from "../workers/queues";
import {
  createOtp,
  incrementAttempts,
  invalidatePriorUnconsumed,
  latestOtpFor,
} from "../repositories/otp.repo";
import { limitOtpSend, limitOtpVerify } from "../api/middleware/rateLimit";
import { AppError } from "../api/middleware/appError";

// The OTP state machine (AUTH-01). Non-enumerability is enforced by FLOW SHAPE, not
// branches: request-otp creates a code for ANY campus address — there is no user
// lookup anywhere in this path — and verify-otp (Task 3) returns one generic 401 for
// every failure mode. Mail is enqueued from HERE and nowhere else (WORK-01): exactly
// one producer call, after the OtpCode row write, never inside a Prisma transaction.

const CAMPUS_SUFFIX = "@lnmiit.ac.in";
const OTP_TTL_MS = 10 * 60 * 1000; // 10-minute TTL
const RESEND_COOLDOWN_MS = 60 * 1000; // 60s resend cooldown — enforced in Postgres (A3), zero Redis

/**
 * The D-12 suspension copy (T-06-08) — a FIXED constant thrown byte-identically by
 * BOTH OTP doors. 02-03 non-enumerability discipline: it fires exclusively for the
 * email the caller themselves supplied, so non-banned addresses never see it and no
 * enumeration channel opens; it reveals no other account state and interpolates no
 * email, reporter, or admin data. The request-OTP screen renders it verbatim in its
 * existing error Alert slot (UI-SPEC S-auth amendment — zero client mechanism).
 */
export const BANNED_OTP_COPY =
  "This account has been suspended and can't receive a sign-in code. If you think this is a mistake, contact the marketplace moderators.";

/** The UI-SPEC success copy — identical for every campus address, registered or not. */
function successMessage(email: string): string {
  return `If ${email} is an @lnmiit.ac.in address, a 6-digit code is on its way. It expires in 10 minutes.`;
}

export const sha256 = (value: string): string =>
  createHash("sha256").update(value).digest("hex");

/** 6-digit code from the CSPRNG — never Math.random (Do-Not-Hand-Roll). */
export function generateOtp(): { raw: string; hash: string } {
  const raw = String(randomInt(0, 1_000_000)).padStart(6, "0");
  return { raw, hash: sha256(raw) };
}

/**
 * request-otp: domain gate → send limits → Postgres cooldown → hashed row → the ONE
 * mail enqueue. Defense-in-depth: the schema refine already rejected non-campus
 * addresses at the edge; the service re-checks so a direct caller cannot bypass it.
 */
export async function requestOtp(
  email: string,
  ip: string,
): Promise<{ message: string }> {
  // Casing discipline (CR-01 gap closure): every email-keyed operation below runs on
  // the canonical lowercase value — the rate window must not be splittable by casing
  // (an abuser must not multiply a 5-send budget into per-casing budgets), and the
  // D-12 door-1 banned lookup keys on exact string equality against storage whose
  // casing is canonical (campusEmail's contract transform + the lowercase backfill).
  const canonical = email.toLowerCase();
  if (!isCampusEmail(canonical)) {
    throw new AppError(422, "INVALID_EMAIL_DOMAIN", CAMPUS_GATE_COPY);
  }

  await limitOtpSend(canonical, ip);

  // D-12 door 1 (SAFE-03, 06-03): a banned email can never receive a code. Placement
  // is deliberate — AFTER the limiter, so an abuser burns their own send window
  // before learning anything, and BEFORE any OtpCode row or mail job (one indexed
  // read; the gate only ever fires for the caller's own banned address, so
  // non-banned users never see this path — 02-03 discipline). The lookup keys on the
  // canonical value: a mixed-case variant of a banned address must miss nothing
  // (CR-01 — the raw string was a full ban bypass).
  const banned = await prisma.user.findUnique({
    where: { email: canonical },
    select: { bannedAt: true },
  });
  if (banned?.bannedAt) {
    throw new AppError(403, "ACCOUNT_SUSPENDED", BANNED_OTP_COPY);
  }

  // 60s resend cooldown from OtpCode.createdAt in Postgres (A3) — zero Redis commands.
  const latest = await latestOtpFor(canonical);
  if (latest && Date.now() - latest.createdAt.getTime() < RESEND_COOLDOWN_MS) {
    throw new AppError(
      429,
      "RATE_LIMITED",
      "Wait a minute before requesting another code.",
    );
  }

  const { raw, hash } = generateOtp();
  // A new request invalidates prior unconsumed codes for the email, matching the
  // "check the latest email" copy.
  await invalidatePriorUnconsumed(canonical);
  await createOtp({
    email: canonical,
    codeHash: hash,
    expiresAt: new Date(Date.now() + OTP_TTL_MS),
  });

  // The single producer call (WORK-01's only authorized mail entry point) — AFTER the
  // row write, NEVER inside a Prisma transaction (anti-pattern: blocking calls inside
  // interactive transactions). The plaintext code exists only in the transient job.
  await mailQueue.add("otp", { kind: "otp", to: canonical, code: raw });

  return { message: successMessage(canonical) };
}

// --- verify-otp (Task 3) ---------------------------------------------------------------

const INVALID_OTP_MESSAGE = "Invalid or expired code. Request a new one.";

// Timing pad (Pattern 2): when no row exists, compare against a precomputed dummy
// digest so the sub-millisecond cost of the compare does not leak row existence.
const DUMMY_HASH = sha256("000000");

/** Fixed-length SHA-256 digest compare with the equal-length guard + dummy pad. */
export function matchesStored(storedHash: string | null, raw: string): boolean {
  const a = Buffer.from(storedHash ?? DUMMY_HASH, "hex");
  const b = Buffer.from(sha256(raw), "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * verify-otp: domain gate → verify limits → branch ONLY on code validity, never on
 * registration. Missing row / expired / over-cap / wrong code all throw the SAME
 * generic 401 INVALID_OTP. On match, ONE DB-only interactive transaction atomically
 * consumes the code (count 0 = a concurrent verify won) and upserts the User — the
 * account exists only after correct OTP entry.
 */
export async function verifyOtp(
  email: string,
  code: string,
  ip: string,
): Promise<{
  user: {
    id: string;
    email: string;
    displayName: string | null;
    hostel: string | null;
    batch: number | null;
    // Session-engine principal fields (02-04 issueSession signs the access token from
    // them). The route's sessionResponseSchema.parse strips them off the wire.
    tokenVersion: number;
    role: string;
  };
  profileComplete: boolean;
}> {
  // Casing discipline (CR-01 gap closure): same entry-level canonicalization as
  // requestOtp — the canonical value feeds EVERY email-keyed statement below, so a
  // mixed-case variant of a stored address cannot split the identity.
  const canonical = email.toLowerCase();
  if (!canonical.endsWith(CAMPUS_SUFFIX)) {
    throw new AppError(
      422,
      "INVALID_EMAIL_DOMAIN",
      "Only @lnmiit.ac.in addresses can sign in",
    );
  }

  await limitOtpVerify(ip);

  const row = await latestOtpFor(canonical);
  const now = new Date();
  const usable =
    row !== null &&
    row.consumedAt === null &&
    row.expiresAt > now &&
    row.attempts < 5;

  if (!usable || row === null) {
    // Short-circuit — but run the uniform timing compare against the stored (or
    // dummy) digest so the failure path costs the same whether or not a row exists.
    matchesStored(row?.codeHash ?? null, code);
    throw new AppError(401, "INVALID_OTP", INVALID_OTP_MESSAGE);
  }

  if (!matchesStored(row.codeHash, code)) {
    await incrementAttempts(row.id);
    throw new AppError(401, "INVALID_OTP", INVALID_OTP_MESSAGE);
  }

  // ONE DB-only transaction (the mail job was enqueued at request time — no blocking
  // calls inside the transaction, anti-pattern row). The conditional updateMany is
  // the serialization point: count 0 means a concurrent verify consumed first.
  const user = await prisma.$transaction(async (tx) => {
    const consumed = await tx.otpCode.updateMany({
      where: { id: row.id, consumedAt: null, attempts: { lt: 5 } },
      data: { consumedAt: now },
    });
    if (consumed.count === 0) {
      throw new AppError(401, "INVALID_OTP", INVALID_OTP_MESSAGE);
    }
    const upserted = await tx.user.upsert({
      // Canonical where-clause (CR-01): this is what guarantees the door-2 gate reads
      // the BANNED row instead of minting a fresh bannedAt:null one — a mixed-case
      // verify of a banned address upserts onto the existing lowercase row (empty
      // update, bannedAt intact) rather than creating a new clean account.
      where: { email: canonical },
      // Account created with schema defaults on first correct OTP entry — plus the
      // D-01 pairing (Pitfall 8, 06-03): an allowlisted email stamps itself ADMIN
      // right here, so a first-boot admin who signs up AFTER a boot with an empty
      // roster is promoted at first correct OTP entry WITHOUT a restart.
      create: {
        email: canonical, // storage casing is canonical by construction (CR-01)
        ...(env.ADMIN_EMAILS.includes(canonical) ? { role: "ADMIN" } : {}),
      },
      // Promote-only stamp: the boot sync (admin-sync.service.ts) owns demotion —
      // verify time never strips a role. The stamp keys on the canonical value; env
      // ADMIN_EMAILS is already trim/lowercase-normalized at env.ts, so the two align.
      update: env.ADMIN_EMAILS.includes(canonical) ? { role: "ADMIN" } : {},
    });
    await tx.otpCode.update({
      where: { id: row.id },
      data: { userId: upserted.id },
    });
    return upserted;
  });

  // D-12 door 2 (SAFE-03/Pitfall 1, 06-03) — the LOAD-BEARING ban gate: the upsert's
  // empty update leaves tokenVersion at the banned (incremented) value, but
  // issueSession signs from THIS fresh row, so WITHOUT this check a code requested
  // inside the 10-minute pre-ban window would mint a valid session and the ban would
  // be cosmetic. The upsert's canonical where-clause (CR-01) is what guarantees this
  // gate reads the BANNED row instead of minting a fresh bannedAt:null one. Kept
  // OUTSIDE the transaction (the OTP consumption may stand — a banned user burning
  // one code is harmless) and BEFORE any session state changes.
  if (user.bannedAt) {
    throw new AppError(403, "ACCOUNT_SUSPENDED", BANNED_OTP_COPY);
  }

  const profileComplete =
    user.displayName !== null && user.hostel !== null && user.batch !== null;
  return {
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      hostel: user.hostel,
      batch: user.batch,
      tokenVersion: user.tokenVersion,
      role: user.role,
    },
    profileComplete,
  };
}
