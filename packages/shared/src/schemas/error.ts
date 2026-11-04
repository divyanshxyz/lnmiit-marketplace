import { z } from "zod";

// The centralized error contract (SC3): every API failure the server emits — and every
// error state the client renders — speaks this exact shape. Zod 4 idioms throughout.

/** Closed vocabulary of application error codes carried on every error response. */
export const appErrorCodeSchema = z.enum([
  "VALIDATION_ERROR",
  "MALFORMED_JSON",
  "NOT_FOUND",
  "CONFLICT",
  "DB_P2002",
  "DB_P2025",
  "INTERNAL",
  // Phase 2 auth codes (02-03): campus-domain gate, uniform OTP failure, rate limits.
  // Session codes (UNAUTHORIZED/SESSION_INVALID/SESSION_REFRESH_RACE) are appended by
  // 02-04 in its own wave. PROFILE_INCOMPLETE is deliberately NOT minted — the
  // needs-profile gate rides sessionResponseSchema.profileComplete, not an error code.
  "INVALID_EMAIL_DOMAIN",
  "INVALID_OTP",
  "RATE_LIMITED",
  // Session codes (02-04): access-guard rejection, dead/absent refresh session, and
  // the two-tab rotation race that the grace window deliberately does NOT punish.
  "UNAUTHORIZED",
  "SESSION_INVALID",
  "SESSION_REFRESH_RACE",
  // Phase 6 trust & safety codes (06-01): FORBIDDEN is requireAdmin's 403 (consumed by
  // 06-02's admin router); ACCOUNT_SUSPENDED is the banned-account OTP gate copy
  // (consumed by 06-03's request-otp/verify-otp doors). Both join the vocabulary
  // BEFORE any AppError throw site exists — typecheck enforces the code strings there.
  "FORBIDDEN",
  "ACCOUNT_SUSPENDED",
]);

export type ErrorCode = z.infer<typeof appErrorCodeSchema>;

// THE centralized error shape: { error: { code, message, details? } }.
export const errorResponseSchema = z.object({
  error: z.object({
    code: appErrorCodeSchema,
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

export type ErrorResponse = z.infer<typeof errorResponseSchema>;
