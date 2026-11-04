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

// --- Phase 3 (03-04): per-user daily caps for listing creation and signature issuance.
// Same REST seam as the OTP windows: ~1 REST command per call, no per-request
// existence probes — the Upstash 500K/mo command budget never pays for a check that
// only fires on abuse (Pitfall 10). Both are fixed 24h windows keyed on userId.
const LISTING_CAP_MESSAGE =
  "You've reached today's posting limit. Try again tomorrow."; // UI-SPEC 429 copy — distinct from the OTP copy on purpose

const perUserListingCreate = new Ratelimit({
  redis: redisRest,
  limiter: Ratelimit.fixedWindow(env.LISTING_DAILY_CAP, "24 h"),
  prefix: "rl:listing:create", // D-07
});
const perUserUploadSign = new Ratelimit({
  redis: redisRest,
  limiter: Ratelimit.fixedWindow(env.UPLOAD_SIGN_DAILY_CAP, "24 h"),
  prefix: "rl:upload:sig", // orphan-upload abuse window (T-03-03)
});
const perUserRelist = new Ratelimit({
  redis: redisRest,
  limiter: Ratelimit.fixedWindow(env.RELIST_DAILY_CAP, "24 h"),
  prefix: "rl:listing:relist", // D-03: the ARCHIVED→AVAILABLE relist edge (04-01)
});

const RELIST_CAP_MESSAGE =
  "You've reached today's relist limit. Try again tomorrow."; // UI-SPEC 429 copy — the D-03 relist gate

// --- Phase 5 (05-01, CHAT-02/T-05-02): per-user chat message cap. Same REST seam as
// every window above (~1 command per send call, no probes) — a fixed 5-minute window
// keyed on userId bounds room spam (Research A3), env-tunable per the cap-tunables
// precedent. The SERVICE calls limitChatMessage before the write (the call-site rule).
const CHAT_MSG_CAP_MESSAGE =
  "You're sending messages too quickly. Try again in a moment."; // UI-SPEC message-429 copy

const perUserChatMessage = new Ratelimit({
  redis: redisRest,
  limiter: Ratelimit.fixedWindow(env.CHAT_MSG_CAP, "5 m"),
  prefix: "rl:chat:msg",
});

// --- Phase 5 (05-02, CHAT-03/T-05-06): per-user offer cap. Same REST seam as every
// window above (~1 command per offer call, no probes) — a fixed 1-hour window keyed on
// userId bounds offer spam (Research A3), env-tunable per the cap-tunables precedent.
// The SERVICE calls limitOffer before the write (the call-site rule) — never the route.
const OFFER_CAP_MESSAGE =
  "You're sending offers too quickly. Try again in a moment."; // UI-SPEC offer-429 copy

const perUserOffer = new Ratelimit({
  redis: redisRest,
  limiter: Ratelimit.fixedWindow(env.OFFER_CAP, "1 h"),
  prefix: "rl:chat:offer",
});

// --- Phase 6 (06-01, SAFE-01/T-06-01): per-user report cap. Same REST seam as every
// window above (~1 command per report call, no probes) — a fixed 24-hour window keyed
// on userId bounds queue flooding (D-08's submission layer), env-tunable per the
// cap-tunables precedent. The SERVICE calls limitReport before the write (the
// call-site rule) — never the route.
const REPORT_CAP_MESSAGE =
  "You're reporting too quickly. Try again in a moment."; // UI-SPEC report-429 copy — own message constant, never reuse another cap's copy

const perUserReport = new Ratelimit({
  redis: redisRest,
  limiter: Ratelimit.fixedWindow(env.REPORT_DAILY_CAP, "24 h"),
  prefix: "rl:report",
});

/** Throws 429 RATE_LIMITED when the per-user chat message cap is exhausted (T-05-02). */
export async function limitChatMessage(userId: string): Promise<void> {
  const { success } = await perUserChatMessage.limit(userId);
  if (!success) {
    throw new AppError(429, "RATE_LIMITED", CHAT_MSG_CAP_MESSAGE);
  }
}

/** Throws 429 RATE_LIMITED when the per-user hourly offer cap is exhausted (T-05-06). */
export async function limitOffer(userId: string): Promise<void> {
  const { success } = await perUserOffer.limit(userId);
  if (!success) {
    throw new AppError(429, "RATE_LIMITED", OFFER_CAP_MESSAGE);
  }
}

/** Throws 429 RATE_LIMITED when the per-user daily report cap is exhausted (T-06-01). */
export async function limitReport(userId: string): Promise<void> {
  const { success } = await perUserReport.limit(userId);
  if (!success) {
    throw new AppError(429, "RATE_LIMITED", REPORT_CAP_MESSAGE);
  }
}

/** Throws 429 RATE_LIMITED when the per-user daily posting cap is exhausted (D-07). */
export async function limitListingCreate(userId: string): Promise<void> {
  const { success } = await perUserListingCreate.limit(userId);
  if (!success) {
    throw new AppError(429, "RATE_LIMITED", LISTING_CAP_MESSAGE);
  }
}

/** Throws 429 RATE_LIMITED when the per-user daily relist cap is exhausted (D-03). */
export async function limitRelist(userId: string): Promise<void> {
  const { success } = await perUserRelist.limit(userId);
  if (!success) {
    throw new AppError(429, "RATE_LIMITED", RELIST_CAP_MESSAGE);
  }
}

/** Throws 429 RATE_LIMITED when the per-user daily signature-issuance cap is exhausted. */
export async function limitUploadSign(userId: string): Promise<void> {
  const { success } = await perUserUploadSign.limit(userId);
  if (!success) {
    throw new AppError(429, "RATE_LIMITED", RATE_LIMITED_MESSAGE);
  }
}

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
