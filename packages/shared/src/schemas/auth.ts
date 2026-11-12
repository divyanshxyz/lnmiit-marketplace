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
//
// OAuth landing contract (16-02, D-01/D-05/D-06): this file also owns the cross-app
// landing vocabulary — the CLOSED six-code OAUTH_LANDING_CODES tuple and the
// OAUTH_LANDING_COPY map — plus the promoted BANNED_OTP_COPY (one home in shared;
// otp.service imports it back). Byte-identity across doors is enforced by import,
// not by re-typed strings: a second literal anywhere reopens the enumeration channel.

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

/**
 * The D-12 suspension copy (T-06-08, promoted to shared by 16-02 per D-05) — the
 * FIXED string thrown byte-identically by BOTH otp.service 403 doors (requestOtp
 * and verifyOtp, which re-import it through the re-export) and rendered as the
 * Google door's `suspended` landing via OAUTH_LANDING_COPY below. The 02-03
 * non-enumerability discipline carries over: it fires exclusively for an identity
 * the caller themselves controls (their own email at the OTP doors; their own
 * completed Google consent at the OAuth door), so it reveals no other account
 * state and opens no enumeration channel. Consumers IMPORT — a second literal
 * anywhere reopens copy drift.
 */
export const BANNED_OTP_COPY =
  "This account has been suspended and can't receive a sign-in code. If you think this is a mistake, contact the marketplace moderators.";

/**
 * The `?oauth=` landing-code enum (D-01, CLOSED): exactly these six codes, in
 * order — campus, suspended, declined, state, error, unavailable. The tuple is
 * the single source of the set and `OauthLandingCode` is derived from it, so a
 * seventh code or a per-consumer synonym is not representable. The Google door
 * (16-03) 302s to `/auth?oauth=<code>`; Phase 17 renders the matching copy row
 * from OAUTH_LANDING_COPY. This set IS the Phase 17 client contract (costly
 * reversibility) — extending it is a deliberate, coordinated two-app decision,
 * never a local addition.
 */
export const OAUTH_LANDING_CODES = [
  "campus",
  "suspended",
  "declined",
  "state",
  "error",
  "unavailable",
] as const;

export type OauthLandingCode = (typeof OAUTH_LANDING_CODES)[number];

/**
 * The landing-copy contract (D-05/D-06, user-approved VERBATIM 2026-11-12): one
 * keyed map, zero per-consumer strings. The campus value IS CAMPUS_GATE_COPY and
 * the suspended value IS BANNED_OTP_COPY — toBe identity, proven by import via
 * the auth.test.ts pins, so re-typing can never land green — and the other four
 * values are the exact approved strings (em-dashes and all). Phase 17 renders
 * this map verbatim; the copy never branches on registration status
 * (non-enumerability), and `Record<OauthLandingCode, string>` makes the map's
 * cardinality drift with the tuple impossible.
 */
export const OAUTH_LANDING_COPY: Record<OauthLandingCode, string> = {
  campus: CAMPUS_GATE_COPY,
  suspended: BANNED_OTP_COPY,
  declined:
    "Google sign-in was cancelled — no worries. Continue with your institute email below, or try Google again.",
  state:
    "That Google sign-in attempt expired. Try Google again, or continue with your institute email below.",
  error:
    "Google sign-in hit a snag. Try again, or continue with your institute email below.",
  unavailable:
    "Google sign-in isn't set up right now — continue with your institute email below.",
};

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
