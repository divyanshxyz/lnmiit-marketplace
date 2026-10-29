import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { env } from "../../config/env";
import { AppError } from "./appError";

// Fixed-window rate limits for the OTP endpoints (AUTH-01 anti-abuse, T-02-08), built
// on the @upstash/ratelimit REST SDK. REST (not the BullMQ TCP connection) is
// deliberate: it is connectionless and costs ~1 command per request, so the limiter
// adds nothing to the worker's ioredis command budget.
//
// The OTP_DAILY_BUDGET window is the only guard that protects the whole campus's
// signup ability from a per-email/per-IP-distributed flood burning the Gmail 500/day
// sender quota (02-RESEARCH open question 3, resolved YES) — 300/day keeps ~200 sends
// of headroom. Window sizes read the 02-01 env tunables.
const redisRest = Redis.fromEnv(); // vendor-verified: reads UPSTASH_REDIS_REST_URL/TOKEN

const perEmailSend = new Ratelimit({
  redis: redisRest,
  limiter: Ratelimit.fixedWindow(env.OTP_SEND_PER_EMAIL, "15 m"),
  prefix: "rl:otp:email",
});
const perIpSend = new Ratelimit({
  redis: redisRest,
  limiter: Ratelimit.fixedWindow(env.OTP_SEND_PER_IP, "1 h"),
  prefix: "rl:otp:ip",
});
const perIpVerify = new Ratelimit({
  redis: redisRest,
  limiter: Ratelimit.fixedWindow(env.OTP_VERIFY_PER_IP, "10 m"),
  prefix: "rl:otp:vip",
});
const dailyBudget = new Ratelimit({
  redis: redisRest,
  limiter: Ratelimit.fixedWindow(env.OTP_DAILY_BUDGET, "24 h"),
  prefix: "rl:otp:daily",
});

const RATE_LIMITED_MESSAGE =
  "Too many attempts. Wait a few minutes and try again.";

/** Throws 429 RATE_LIMITED when any send window (per-email, per-IP, daily) is exhausted. */
export async function limitOtpSend(email: string, ip: string): Promise<void> {
  const [byEmail, byIp, daily] = await Promise.all([
    perEmailSend.limit(email),
    perIpSend.limit(ip),
    dailyBudget.limit("global"),
  ]);
  if (!byEmail.success || !byIp.success || !daily.success) {
    throw new AppError(429, "RATE_LIMITED", RATE_LIMITED_MESSAGE);
  }
}

/** Throws 429 RATE_LIMITED when the per-IP verify window is exhausted. */
export async function limitOtpVerify(ip: string): Promise<void> {
  const { success } = await perIpVerify.limit(ip);
  if (!success) {
    throw new AppError(429, "RATE_LIMITED", RATE_LIMITED_MESSAGE);
  }
}
