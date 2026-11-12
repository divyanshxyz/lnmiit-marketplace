import { isCampusEmail } from "@lnm/shared";
import { z } from "zod";

// Zod-validated environment, parsed once at boot (Pattern 2, SC1).
// Fail-fast at import: any process entry point that imports this module with an invalid
// environment crashes at startup, not at first request.
export const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.url(), // pooled -pooler host (runtime, adapter)
  DIRECT_URL: z.url(), // direct host (CLI/migrations via prisma.config.ts)
  CLIENT_URL: z.url().default("http://localhost:5173"),
  REDIS_URL: z.url(), // Upstash TCP rediss:// endpoint — the ONE ioredis connection BullMQ shares (config/redis.ts)
  UPSTASH_REDIS_REST_URL: z.url(), // @upstash/ratelimit REST endpoint — vendor-verified Redis.fromEnv() name
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1), // @upstash/ratelimit REST token — Redis.fromEnv() name
  JWT_ACCESS_SECRET: z.string().min(32), // HS256 signing secret for 15-min access tokens (T-02-01: no default, boot crashes without it)
  MAIL_TRANSPORT: z.enum(["console", "gmail"]).default("console"), // D-02: console = OTP printed in terminal (dev); production forces gmail
  GMAIL_USER: z.email().optional(), // Gmail SMTP sender — absent → console transport per D-02 (collected at 02-02's gate)
  GMAIL_APP_PASSWORD: z.string().optional(), // 16-digit Gmail app password — never the account password
  // Google OAuth door trio (16-01, AUTH-07) — OPTIONAL, mirroring the GMAIL_* shapes:
  // absent means the Google door is INERT (D-03 — /google/start 302s to
  // /auth?oauth=unavailable), never a boot failure. A required key here would kill every
  // server suite on machines/CI without them (env.ts exits(1) at import — Pitfall 8).
  // Values land in repo-root .env only (D-08), consumed solely by the Google exchanger.
  GOOGLE_CLIENT_ID: z.string().min(1).optional(), // GCP OAuth client ID (Web application) — pasted from Google Auth Platform
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(), // GCP OAuth client secret — server-only, never logged, never committed
  GOOGLE_REDIRECT_URI: z.url().optional(), // must byte-match the client's registered redirect URI (http://localhost:5173/api/auth/google/callback)
  MAIL_FROM: z.string().default("LNMIIT Marketplace"), // From header for all transactional mail
  OTP_SEND_PER_EMAIL: z.coerce.number().int().positive().default(5), // rate limit: request-otp per-email window (02-RESEARCH Pitfall 4 / A7)
  OTP_SEND_PER_IP: z.coerce.number().int().positive().default(30), // rate limit: request-otp per-IP window
  OTP_VERIFY_PER_IP: z.coerce.number().int().positive().default(20), // rate limit: verify-otp per-IP window
  OTP_DAILY_BUDGET: z.coerce.number().int().positive().default(300), // global daily send budget — keeps ~200 sends under Gmail's 500/day
  // Cloudinary signed direct uploads (LIST-01, Phase 3) — REQUIRED, unlike the Gmail-optional
  // pair: the signature endpoint cannot mint scoped signatures without the account's key pair.
  // Server-only secret — never sent to the client; the client bundle gets cloud name + key +
  // signature only (T-03-05). Boot fails fast without them, same gate shape as JWT_ACCESS_SECRET.
  CLOUDINARY_CLOUD_NAME: z.string().min(1), // Console -> Dashboard -> Product environment credentials
  CLOUDINARY_API_KEY: z.string().min(1), // same dashboard section — public half of the signing pair
  CLOUDINARY_API_SECRET: z.string().min(1), // same dashboard section (reveal) — SERVER-ONLY, signs every upload
  LISTING_DAILY_CAP: z.coerce.number().int().positive().default(10), // D-07: per-user 24h posting cap (rl:listing:create)
  UPLOAD_SIGN_DAILY_CAP: z.coerce.number().int().positive().default(50), // per-user 24h signature-issuance cap (rl:upload:sig) — orphan-upload abuse window
  RELIST_DAILY_CAP: z.coerce.number().int().positive().default(3), // D-03: per-user 24h relist (ARCHIVED→AVAILABLE) cap (rl:listing:relist) — anti-bump, env-tunable per Research A4
  CHAT_MSG_CAP: z.coerce.number().int().positive().default(30), // per-user chat message cap (rl:chat:msg, fixed 5-min window) — Research A3, env-tunable
  OFFER_CAP: z.coerce.number().int().positive().default(10), // per-user offer cap (rl:chat:offer, fixed 1-hour window) — Research A3, env-tunable
  REPORT_DAILY_CAP: z.coerce.number().int().positive().default(10), // D-08: per-user 24h report cap (rl:report) — the submission half of the two-layer abuse net, env-tunable per the cap-tunables precedent (Research A7)
  // D-01 (06-03): the single admin lever — CSV @lnmiit.ac.in addresses in the repo-root
  // .env, parsed through the SWEEP_DRY_RUN fail-fast transform shape (trim, lowercase,
  // drop empties). OPTIONAL: absent/empty parses to [] = empty allowlist = NO admins and
  // an inert dashboard — expected, never a boot failure. Rotation = edit .env + restart
  // (the SWEEP_DRY_RUN discipline). Consumers normalize with Set semantics
  // (admin-sync.service.ts boot sync + the verifyOtp role stamp).
  // GATE-04/D-08 (15-03): every entry is campus-verified at this parse via the ONE
  // shared matcher (isCampusEmail, @lnm/shared barrel) — branch-domain admin entries
  // are legal (the 15-01 widening); a typo'd or non-campus entry fails the parse at
  // boot, the fail-fast contract every other key here follows (IN-01 closure). The
  // refine is every(): vacuously true for [], so the empty allowlist stays legal —
  // no min(1), the key stays optional.
  ADMIN_EMAILS: z
    .string()
    .default("")
    .transform((v) =>
      v
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    )
    .refine((list) => list.every(isCampusEmail), {
      message: "every ADMIN_EMAILS entry must be an institute address",
    }),
  // Dry-run-first gate for the 04-03 maintenance sweeps (WORK-02/03). STRING-BACKED on
  // purpose — NOT z.coerce.boolean(), which is verified against the installed zod to
  // parse "false" as true (Boolean("false") is true) and would make the documented
  // enforcement flip unreachable (every sweep permanently log-only). absent → true (the
  // shipped dry-run default); "false" → false (enforcement: set the literal string in
  // .env + restart — a deploy-config change, never a code change; read at RUN time);
  // anything else ("TRUE"/"1"/"yes") FAILS the parse — the same fail-fast boot contract
  // every other envSchema key carries (04-03 Task 1's env.test.ts pins all four cases).
  SWEEP_DRY_RUN: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),
  // Phase 7 (07-01, D-03 same-origin production serving): absolute path to the built SPA
  // client — the host dashboard sets it to the container's built-client path
  // (/app/apps/client/dist); never a relative path (express.static resolves against the
  // process cwd). OPTIONAL, and absent is the NORMAL dev state: no STATIC_ROOT means
  // statics are never mounted and the Vite proxy flow is byte-for-byte unchanged. This
  // env key — NOT a NODE_ENV mutation — is the testable production gate precisely because
  // env.ts parses ONCE at import (below): a test can stub the key before a dynamic
  // re-import and prove both env shapes (07-PATTERNS assignment 2).
  STATIC_ROOT: z.string().min(1).optional(),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment:", z.treeifyError(parsed.error));
  process.exit(1);
}

export const env = parsed.data;
