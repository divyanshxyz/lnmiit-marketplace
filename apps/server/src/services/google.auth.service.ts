import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Response } from "express";
import {
  OAUTH_LANDING_COPY,
  isCampusEmail,
  isSafeReturnPath,
} from "@lnm/shared";
import type { OauthLandingCode } from "@lnm/shared";
import { Prisma, type User } from "../generated/prisma/client";
import { env } from "../config/env";
import { prisma } from "../lib/prisma";
import { mailQueue } from "../workers/queues";
import { buildConsentUrl, resolveGoogleExchanger } from "./google.exchanger";

// Google auth door (16-03): the third auth door — state cookie (T-16-06), claims gate
// (T-16-08), sub-first lookup-or-link (T-16-11), ban/admin parity (T-16-10) —
// converging on the SAME issueSession seam as the OTP door (nothing downstream learns
// Google exists; token.service is untouched). Every user-facing failure is an
// OauthLandingError whose code the ROUTE 302s to the locked six-code set (D-01); the
// service owns NO redirect shape. The error message carries the shared landing copy
// (OAUTH_LANDING_COPY — whose campus entry IS CAMPUS_GATE_COPY and suspended entry IS
// BANNED_OTP_COPY by toBe identity, D-05) so server logs surface the exact
// user-approved string that fired — imported, never re-typed. No Redis, no limiter
// (D-07): the single-use state cookie is the binding control (RFC 9700).

export const OAUTH_STATE_COOKIE = "mp_oauth_state";

// Cookie discipline (token.service.ts:56-89 precedent): the state cookie rides ONLY
// the /api/auth path (the blast-radius limiter) and is SameSite=Lax because Google's
// redirect back is a cross-site top-level GET — Strict cookies would never arrive.
// Set and cleared with IDENTICAL flags; the clear is UNCONDITIONAL FIRST in the
// callback (single-use — the load-bearing order of research Pattern 2).
const STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "lax",
  path: "/api/auth",
} as const;
const STATE_COOKIE_TTL_MS = 10 * 60 * 1000; // 10-minute single-use window (RFC 9700)

export class OauthLandingError extends Error {
  readonly landing: OauthLandingCode;
  constructor(landing: OauthLandingCode) {
    super(OAUTH_LANDING_COPY[landing]);
    this.name = "OauthLandingError";
    this.landing = landing;
  }
}

type StatePayload = { nonce: string; from: unknown };

function parseStatePayload(raw: string | undefined): StatePayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf8"),
    ) as { nonce?: unknown; from?: unknown };
    if (typeof parsed.nonce !== "string") return null;
    return { nonce: parsed.nonce, from: parsed.from };
  } catch {
    return null;
  }
}

/** Fixed-length timing-safe compare with the equal-length guard (matchesStored shape). */
function noncesMatch(cookieNonce: string, stateParam: string | undefined) {
  if (typeof stateParam !== "string") return false;
  const a = Buffer.from(cookieNonce, "utf8");
  const b = Buffer.from(stateParam, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function setStateCookie(res: Response, payload: StatePayload): void {
  res.cookie(
    OAUTH_STATE_COOKIE,
    Buffer.from(JSON.stringify(payload)).toString("base64url"),
    { ...STATE_COOKIE_OPTIONS, maxAge: STATE_COOKIE_TTL_MS },
  );
}

/** Exact flags repeated incl. path — a clear that misses the path clears nothing. */
function clearStateCookie(res: Response): void {
  res.clearCookie(OAUTH_STATE_COOKIE, { ...STATE_COOKIE_OPTIONS });
}

/**
 * /google/start (D-03/D-04): inert check BEFORE anything else — an absent GOOGLE_*
 * trio lands `unavailable` with no consent URL, no state cookie, and zero upstream
 * calls (the routes are ALWAYS mounted; every start navigation reaches a known SPA
 * state, never a mid-navigation JSON 404). The from return path is validated AT EMBED
 * by the shared hardened isSafeReturnPath (fail closed to "/", T-16-07) and rides
 * INSIDE the state cookie — never a free query param past /google/start (D-02).
 * Returns the consent URL for the route to redirect to.
 */
export function startGoogleAuth(res: Response, rawFrom: unknown): string {
  if (
    !env.GOOGLE_CLIENT_ID ||
    !env.GOOGLE_CLIENT_SECRET ||
    !env.GOOGLE_REDIRECT_URI
  ) {
    throw new OauthLandingError("unavailable");
  }
  const from = isSafeReturnPath(rawFrom) ? rawFrom : "/";
  // 32-byte CSPRNG nonce (RFC 9700 ≥128-bit entropy, one-time) — the state param
  // carries ONLY the nonce; the from payload is bound to it inside the cookie.
  const nonce = randomBytes(32).toString("hex");
  setStateCookie(res, { nonce, from });
  return buildConsentUrl(nonce);
}

/**
 * /google/callback: clear-unconditionally-first → state binding (T-16-06) → exchange
 * behind the seam → claims gate BEFORE any lookup (T-16-08/AUTH-07) → sub-first
 * lookup-or-link with conditional writes (AUTH-08/T-16-11) → ban parity BEFORE any
 * return and before any link write (AUTH-11) — then the route issues the session via
 * tokenService.issueSession VERBATIM and 302s to the re-validated state-carried from.
 */
export async function consumeGoogleCallback(
  res: Response,
  code: string | undefined,
  stateParam: string | undefined,
  errorParam: string | undefined,
  stateCookieRaw: string | undefined,
): Promise<{ user: User; profileComplete: boolean; returnTo: string | null }> {
  // 1. UNCONDITIONAL clear FIRST (single-use): every callback response — success or
  // landing — carries the clearing header, so a replayed navigation finds no state
  // cookie and lands `state` (the load-bearing order of research Pattern 2).
  clearStateCookie(res);

  // 2. State binding (T-16-06, RFC 9700): the nonce was minted into the path-scoped
  // httpOnly cookie AND echoed as the state param; the compare is length-guarded
  // timing-safe. Missing/expired/mismatched/replayed → the same `state` landing (no
  // separate timeout branch — a missing/expired cookie IS a mismatch).
  const payload = parseStatePayload(stateCookieRaw);
  if (!payload || !noncesMatch(payload.nonce, stateParam)) {
    throw new OauthLandingError("state");
  }

  // 3. Google's error branch (Pattern 5's A1 mapping), classified AFTER the state
  // compare — Google echoes state on the error branch, so the CSRF check runs first —
  // and BEFORE the exchange, so error-param paths make ZERO upstream calls (and a
  // crafted code+error pair can never reach the seam): access_denied → declined (the
  // user cancelled/closed the account chooser); any other error param
  // (admin_policy_enforced, org_internal, ...) → error.
  if (errorParam === "access_denied") {
    throw new OauthLandingError("declined");
  }
  if (errorParam) {
    throw new OauthLandingError("error");
  }

  // 4. Exchange (the ONE network boundary — google.exchanger): exchange/verify run
  // BEFORE any DB write, never inside a Prisma transaction (anti-pattern). Failures
  // land `error` via the route's catch-and-land (A1 mapping).
  if (!code) {
    throw new Error("google callback: authorization code missing");
  }
  const exchanger = resolveGoogleExchanger(env);
  const claims = await exchanger.exchange(code);

  // 5. Claims gate BEFORE any lookup (T-16-08, AUTH-07): email present + the LITERAL
  // emailVerified === true (false AND absent both fail closed — Pitfall 3's
  // unverified-linking takeover class) + the ONE shared campus matcher. One `campus`
  // landing byte-identical whether or not the address is registered (non-enumerable:
  // nothing about registration has been read). The hosted-domain claim is never
  // consulted (D-04). Canonicalization is THIS service's one lowercase point: every
  // email-keyed statement below (ban lookup, link, create) runs on it, so a
  // mixed-case Google email cannot split identity or dodge the ban lookup (Pitfall 8).
  const canonical = claims.email.toLowerCase();
  if (
    !claims.email ||
    claims.emailVerified !== true ||
    !isCampusEmail(canonical)
  ) {
    throw new OauthLandingError("campus");
  }

  // 6. Sub-first resolution (AUTH-08, T-16-11): the OIDC sub is THE identity anchor;
  // the canonical email is the one-time linking hint. ALL row mutations are
  // conditional updateMany / create (refreshToken.repo house discipline) — the
  // updateMany count is the ONLY serialization point; no check-then-write anywhere.
  const sub = claims.sub;

  const bySub = await prisma.user.findUnique({ where: { googleId: sub } });
  if (bySub) {
    // Ban parity (AUTH-11): a banned row never mints a session — and this gate can
    // only ever fire for the caller's own Google identity (non-enumerable).
    requireNotBanned(bySub);
    return finish(bySub, payload.from);
  }

  const byEmail = await prisma.user.findUnique({
    where: { email: canonical },
  });
  if (byEmail) {
    // Ban gate BEFORE any link write (AUTH-11): a banned address never gains googleId
    // and never mints a fresh clean row — the canonical-lowercase lookup cannot be
    // dodged by caller casing (Pitfall 8 / T-16-10).
    requireNotBanned(byEmail);
    let resolved: User;
    if (byEmail.googleId === null) {
      // First link: the conditional updateMany is the serialization point — count 0
      // means a concurrent racer (verifyOtp's upsert or a parallel Google callback)
      // moved first; the re-read must carry OUR sub or the principals conflict.
      const linked = await prisma.user.updateMany({
        where: { email: canonical, googleId: null },
        data: { googleId: sub }, // ONLY googleId — never email/role/profile (Pitfall 5)
      });
      const reread = await prisma.user.findUnique({
        where: { email: canonical },
      });
      if (!reread || reread.googleId !== sub) {
        throw new OauthLandingError("error");
      }
      if (linked.count === 1) {
        // First-link notification (AUTH-08, 16-04): rides the existing mail queue
        // AFTER the row write (the conditional updateMany above), never inside a
        // Prisma transaction (otp.service.ts:107 producer discipline). The count-0
        // raced re-link skips this block and every failure landing throws BEFORE
        // this line (the re-read guard above) — first link ONLY, re-links silent.
        await mailQueue.add("google-linked", {
          kind: "google-linked",
          to: canonical,
        });
        console.log(
          "[google] linked %s to sub=%s (first link)",
          canonical,
          sub,
        );
      }
      resolved = reread;
    } else if (byEmail.googleId !== sub) {
      // Conflicting Google principal on one campus email (T-16-11): attack signal —
      // the stored googleId is NEVER overwritten; the unique constraint backstops.
      throw new OauthLandingError("error");
    } else {
      resolved = byEmail; // a raced link already converged on our sub — proceed
    }
    return finish(resolved, payload.from);
  }

  // 7. CREATE: the concurrent racer is verifyOtp's upsert — the email-unique P2002 is
  // the serialization point; the re-read converges on one row whose googleId must be
  // OUR sub or the principals conflict. Profile fields ride the create (displayName
  // from Google); hostel + batch stay null so the needs-profile flow collects them
  // (D-02).
  let created: User;
  try {
    created = await prisma.user.create({
      data: {
        email: canonical, // storage casing is canonical by construction (CR-01)
        googleId: sub,
        displayName: claims.displayName,
        // Create-path admin stamp (AUTH-11/Pitfall 5): the OTP door's create-branch
        // shape (otp.service.ts upsert create) replicated verbatim — the env
        // allowlist is already trim/lowercase-normalized at env.ts, so it aligns
        // with the canonical key. The LINK path above never touches role (its
        // updateMany data stays googleId-only); an allowlisted admin whose FIRST
        // Google sign-in is a link is re-promoted by the boot-sync self-heal
        // (admin-sync.service.ts promote leg) at every restart.
        ...(env.ADMIN_EMAILS.includes(canonical) ? { role: "ADMIN" } : {}),
      },
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      const reread = await prisma.user.findUnique({
        where: { email: canonical },
      });
      if (reread?.googleId === sub) {
        return finish(reread, payload.from);
      }
      throw new OauthLandingError("error");
    }
    throw err;
  }
  console.log("[google] created user %s (sub=%s)", canonical, sub);
  return finish(created, payload.from);
}

/** Ban parity gate (AUTH-11) — the third door's byte-identity with otp.service:227. */
function requireNotBanned(user: User): void {
  if (user.bannedAt) {
    throw new OauthLandingError("suspended");
  }
}

/** The converge shape: profileComplete is SERVER-DERIVED; the from is re-validated AT
 * CONSUME (fail closed to null → the route lands "/") — embed-time validation is
 * never trusted twice (D-02, T-16-07). */
function finish(user: User, from: unknown) {
  return {
    user,
    profileComplete:
      user.displayName !== null && user.hostel !== null && user.batch !== null,
    returnTo: isSafeReturnPath(from) ? from : null,
  };
}
