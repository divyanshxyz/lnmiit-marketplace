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

// Derived from the ONE raw literal above — this file holds exactly one copy of the
// domain in code (GATE-01's single-literal invariant), so widening or narrowing the
// gate later is a matcher-body edit, never a tree-wide sweep (D-01 reversibility).
const CAMPUS_DOMAIN_BARE = CAMPUS_DOMAIN.slice(1); // "lnmiit.ac.in"
const CAMPUS_SUBDOMAIN_SUFFIX = `.${CAMPUS_DOMAIN_BARE}`; // ".lnmiit.ac.in"

/**
 * THE campus gate (GATE-01 / D-01): a lowercased address whose domain part is the
 * exact root (`@lnmiit.ac.in`) or any dot-anchored `*.lnmiit.ac.in` branch subdomain.
 * Plus-addressing fails closed (D-02): every `+tag` alias is a distinct email that
 * would evade the D-12 ban keyed on canonical identity — the check lives INSIDE the
 * matcher so every present and future consumer inherits it, riding the same
 * non-enumerable gate error (no special-case copy).
 *
 * SHAPE WARNING (the widening's signature bug, D-01): bare `endsWith("lnmiit.ac.in")`
 * is FORBIDDEN — lookalike-host exploitable (`user@evil-lnmiit.ac.in` and
 * `user@lnmiit.ac.in.evil.com` both pass it). Testing the dot-anchored suffix against
 * the FULL email is equally wrong — the char before `lnmiit` in an exact-domain email
 * is `@`, not `.`, so `student@lnmiit.ac.in` would be rejected. Split at the last `@`
 * and test the domain part only.
 *
 * Canonical casing (CR-01): the input is lowercased FIRST, so the decision is
 * order-invariant to caller casing — `Student@Lnmiit.Ac.In` is accepted exactly as
 * its lowercase form is.
 */
export function isCampusEmail(email: string): boolean {
  const normalized = email.toLowerCase();
  const at = normalized.lastIndexOf("@");
  if (at === -1) return false;
  const local = normalized.slice(0, at);
  if (local.length === 0 || local.includes("+")) return false;
  const domain = normalized.slice(at + 1);
  return (
    domain === CAMPUS_DOMAIN_BARE || domain.endsWith(CAMPUS_SUBDOMAIN_SUFFIX)
  );
}

/**
 * The gate-copy contract (D-03, byte-identical): ONE message consumed by the
 * `campusEmail` refine below AND BOTH otp.service.ts AppErrors (the requestOtp and
 * verifyOtp doors) — the three can never drift, and no consumer re-types a private
 * copy. Non-enumerability rides on it: the copy branches only on the address shape
 * the caller supplied, never on registration status.
 */
export const CAMPUS_GATE_COPY =
  "Only institute addresses can sign in — @lnmiit.ac.in or a branch domain like @cse.lnmiit.ac.in";

/**
 * The request-OTP success copy (D-04, byte-identical template) — the ONLY
 * interpolating gate constant. otp.service.ts's requestOtp returns it verbatim (the
 * private successMessage retires); the email argument is the caller's OWN canonical
 * input, so the copy stays byte-identical whether or not the address is registered
 * (02-03 non-enumerability) and reveals nothing about account state.
 */
export function campusOtpMailCopy(email: string): string {
  return `If ${email} is an institute address (@lnmiit.ac.in or a branch domain), a 6-digit code is on its way. It expires in 10 minutes.`;
}

/**
 * The request-screen hint copy (D-05, byte-identical) — the client copy row for the
 * RequestOtpScreen form-schema refine; migrates from the screen's private constants
 * in 15-02. Same campus-shape wording as CAMPUS_GATE_COPY, phrased as guidance.
 */
export const CAMPUS_HINT_COPY =
  "Use your institute email — @lnmiit.ac.in or a branch domain like @cse.lnmiit.ac.in. The marketplace is campus-only.";

/**
 * The session-ended copy (D-06, byte-identical) — RequestOtpScreen's recovery-path
 * Alert; migrates from the screen's private constant in 15-02.
 */
export const SESSION_ENDED_COPY =
  "Your session ended. Sign in again with your institute email.";

const campusEmail = z
  .email()
  .transform((v) => v.toLowerCase())
  .refine(isCampusEmail, { message: CAMPUS_GATE_COPY });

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
