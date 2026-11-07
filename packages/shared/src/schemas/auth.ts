import { z } from "zod";

// Auth contracts for the OTP signup flow (AUTH-01), consumed by the server's
// POST /api/auth/request-otp and POST /api/auth/verify-otp routes and by the 02-05
// client forms. Same discipline as echo.ts — paired request/response, validate what
// you send.
//
// Non-enumerability (plan prohibition): the campus-domain refine runs BEFORE any
// rate-limit, cooldown, or mail work, and request-otp's success copy is byte-identical
// whether or not the address is registered. No schema here carries registration status.
//
// Canonical casing (CR-01 gap closure): the value is lowercased BEFORE the suffix
// refine, so every consumer of these schemas receives one canonical lowercase email.
// Email identity is keyed on exact string equality downstream — the D-12 ban gates
// (otp.service's findUnique/upsert), the verifyOtp upsert's create branch, and the
// admin-sync promote/demote legs all match against the already-lowercased env
// allowlist — so raw caller casing was a full ban bypass (a banned row stored
// lowercase plus one uppercased character re-entered at both OTP doors). The
// transform at this contract edge kills the casing before it reaches any of them.

/**
 * The campus gate's suffix literal. Exported (07-02): the seed fixtures' un-loggability
 * invariant (T-07-04) is pinned against THIS literal — not a re-typed copy — so the
 * gate and its pin can never drift apart.
 */
export const CAMPUS_DOMAIN = "@lnmiit.ac.in";

const campusEmail = z
  .email()
  .transform((v) => v.toLowerCase())
  .refine((e) => e.endsWith(CAMPUS_DOMAIN), {
    message: `Only ${CAMPUS_DOMAIN} addresses can sign in`,
  });

/** POST /api/auth/request-otp body — rejected inline for non-campus domains. */
export const requestOtpSchema = z.object({
  email: campusEmail,
});

/** POST /api/auth/request-otp response — the non-enumerable success copy. */
export const requestOtpResponseSchema = z.object({
  message: z.string(),
});

/** POST /api/auth/verify-otp body — same campus gate + a strict 6-digit code. */
export const verifyOtpSchema = z.object({
  email: campusEmail,
  code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code"),
});

/**
 * The authenticated user as the session surface presents it (no token internals).
 * Phase 6 / D-02 (06-03): `role` widens the wire ADDITIVELY (the 05-01 viewerRoomId
 * precedent) — the client's admin-conditional chrome (Admin nav item, /admin gate)
 * reads it, while every admin API re-checks requireAdmin against the fresh DB row
 * (T-06-09: the wire role is UX-only, never a capability). DEFAULT("STUDENT"): a
 * missing/absent role degrades to STUDENT client-side — old cached sessions lose the
 * Admin item, never break the shell.
 */
export const sessionUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  displayName: z.string().nullable(),
  hostel: z.enum(["BH1", "BH2", "BH3", "BH4", "GH"]).nullable(),
  batch: z.number().int().nullable(),
  role: z.enum(["STUDENT", "ADMIN"]).default("STUDENT"),
});

/**
 * POST /api/auth/verify-otp (and later GET /api/auth/me) response.
 * profileComplete is SERVER-DERIVED (all three profile fields non-null) — never
 * client-asserted; it drives the 02-05 needs-profile gate (D-04).
 */
export const sessionResponseSchema = z.object({
  user: sessionUserSchema,
  profileComplete: z.boolean(),
});

export type SessionUser = z.infer<typeof sessionUserSchema>;
export type SessionResponse = z.infer<typeof sessionResponseSchema>;
