import { createHash, randomInt } from "node:crypto";
import { mailQueue } from "../workers/queues";
import {
  createOtp,
  invalidatePriorUnconsumed,
  latestOtpFor,
} from "../repositories/otp.repo";
import { limitOtpSend } from "../api/middleware/rateLimit";
import { AppError } from "../api/middleware/appError";

// The OTP state machine (AUTH-01). Non-enumerability is enforced by FLOW SHAPE, not
// branches: request-otp creates a code for ANY campus address — there is no user
// lookup anywhere in this path — and verify-otp (Task 3) returns one generic 401 for
// every failure mode. Mail is enqueued from HERE and nowhere else (WORK-01): exactly
// one producer call, after the OtpCode row write, never inside a Prisma transaction.

const CAMPUS_SUFFIX = "@lnmiit.ac.in";
const OTP_TTL_MS = 10 * 60 * 1000; // 10-minute TTL
const RESEND_COOLDOWN_MS = 60 * 1000; // 60s resend cooldown — enforced in Postgres (A3), zero Redis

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
  if (!email.endsWith(CAMPUS_SUFFIX)) {
    throw new AppError(
      422,
      "INVALID_EMAIL_DOMAIN",
      "Only @lnmiit.ac.in addresses can sign in",
    );
  }

  await limitOtpSend(email, ip);

  // 60s resend cooldown from OtpCode.createdAt in Postgres (A3) — zero Redis commands.
  const latest = await latestOtpFor(email);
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
  await invalidatePriorUnconsumed(email);
  await createOtp({
    email,
    codeHash: hash,
    expiresAt: new Date(Date.now() + OTP_TTL_MS),
  });

  // The single producer call (WORK-01's only authorized mail entry point) — AFTER the
  // row write, NEVER inside a Prisma transaction (anti-pattern: blocking calls inside
  // interactive transactions). The plaintext code exists only in the transient job.
  await mailQueue.add("otp", { kind: "otp", to: email, code: raw });

  return { message: successMessage(email) };
}
