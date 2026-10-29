import { z } from "zod";

// Auth contracts for the OTP signup flow (AUTH-01), consumed by the server's
// POST /api/auth/request-otp and POST /api/auth/verify-otp routes and by the 02-05
// client forms. Same discipline as echo.ts — paired request/response, validate what
// you send.
//
// Non-enumerability (plan prohibition): the campus-domain refine runs BEFORE any
// rate-limit, cooldown, or mail work, and request-otp's success copy is byte-identical
// whether or not the address is registered. No schema here carries registration status.

const CAMPUS_DOMAIN = "@lnmiit.ac.in";

const campusEmail = z.email().refine((e) => e.endsWith(CAMPUS_DOMAIN), {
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

/** The authenticated user as the session surface presents it (no role/token internals). */
export const sessionUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  displayName: z.string().nullable(),
  hostel: z.enum(["BH1", "BH2", "BH3", "BH4", "GH"]).nullable(),
  batch: z.number().int().nullable(),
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
