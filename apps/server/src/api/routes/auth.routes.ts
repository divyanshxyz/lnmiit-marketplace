import { Router } from "express";
import type { NextFunction, Response } from "express";
import {
  isSafeReturnPath,
  requestOtpResponseSchema,
  requestOtpSchema,
  sessionResponseSchema,
  sessionUserSchema,
  verifyOtpSchema,
} from "@lnm/shared";
import type { SessionUser } from "@lnm/shared";
import { validate } from "../middleware/validate";
import { AppError } from "../middleware/appError";
import { requireAuth } from "../middleware/requireAuth";
import * as otpService from "../../services/otp.service";
import * as tokenService from "../../services/token.service";
import * as googleAuthService from "../../services/google.auth.service";

// Auth routes (AUTH-01/02): validate-at-the-edge, orchestrate the service, respond
// through the shared contract. Controllers stay try/catch-free — Express 5 forwards
// rejections to the centralized errorHandler. requireAuth-guarded routes (/me,
// /logout, /logout-all) mount on this router in Task 2.
//
// DELIBERATE EXCEPTION (16-03, D-01/D-03): the /google/start and /google/callback
// handlers carry the catch-and-land shape — the browser is mid-navigation, so every
// user-facing failure class 302s to /auth?oauth=<code> (the locked six-code set from
// @lnm/shared) instead of JSON; only truly unexpected throws forward to errorHandler,
// whose headersSent bail prevents a double-respond on a half-sent redirect. No JSON
// error ever interrupts the navigation. Both routes are ALWAYS mounted with no limiter
// (D-03/D-07 — the single-use 10-minute state cookie is the binding control, RFC 9700).
export const authRouter = Router();

/**
 * Project a DB user row onto the shared session surface (no token internals). This is
 * the ONE projection point every session response shares (verify-otp, refresh, /me) —
 * D-02 (06-03): the fresh row's role passes through here; the schema's STUDENT default
 * covers any stale consumer that omits it.
 */
export function toSessionUser(user: {
  id: string;
  email: string;
  displayName: string | null;
  hostel: string | null;
  batch: number | null;
  role: string;
}): SessionUser {
  return sessionUserSchema.parse({
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    hostel: user.hostel,
    batch: user.batch,
    role: user.role,
  });
}

export function profileCompleteFor(user: {
  displayName: string | null;
  hostel: string | null;
  batch: number | null;
}): boolean {
  return (
    user.displayName !== null && user.hostel !== null && user.batch !== null
  );
}

authRouter.post(
  "/request-otp",
  validate(requestOtpSchema, "body"),
  async (req, res) => {
    const { message } = await otpService.requestOtp(
      req.body.email,
      req.ip ?? "",
    );
    res.json(requestOtpResponseSchema.parse({ message }));
  },
);

// Signup/login success ALSO mints the first session family and sets both cookies
// (02-04): the response body is the shared session shape; the tokens ride httpOnly.
authRouter.post(
  "/verify-otp",
  validate(verifyOtpSchema, "body"),
  async (req, res) => {
    const { user, profileComplete } = await otpService.verifyOtp(
      req.body.email,
      req.body.code,
      req.ip ?? "",
    );
    await tokenService.issueSession(res, user);
    res.json(
      sessionResponseSchema.parse({
        user: toSessionUser(user),
        profileComplete,
      }),
    );
  },
);

// Silent renewal (AUTH-02): the refresh cookie is path-scoped to /api/auth, so it
// arrives only here (and on logout). Missing cookie → SESSION_INVALID — no cookie-jar
// probing. Rotation (grace-window race vs theft) lives in the service.
authRouter.post("/refresh", async (req, res) => {
  const raw = req.cookies?.[tokenService.REFRESH_COOKIE];
  if (!raw) {
    throw new AppError(
      401,
      "SESSION_INVALID",
      "No session to refresh. Sign in again.",
    );
  }
  const user = await tokenService.rotateSession(res, raw);
  res.json(
    sessionResponseSchema.parse({
      user: toSessionUser(user),
      profileComplete: profileCompleteFor(user),
    }),
  );
});

// Session surface (AUTH-02): the shared session shape, requireAuth-guarded per route.
authRouter.get("/me", requireAuth(), (req, res) => {
  const user = req.user!;
  res.json(
    sessionResponseSchema.parse({
      user: toSessionUser(user),
      profileComplete: profileCompleteFor(user),
    }),
  );
});

// AUTH-03 (D-03): logout revokes ONLY the current device's family server-side and
// clears both cookies. Idempotent — 200 from any page even when the refresh cookie
// was already gone (requireAuth still needs a valid access cookie).
authRouter.post("/logout", requireAuth(), async (req, res) => {
  const raw = req.cookies?.[tokenService.REFRESH_COOKIE];
  if (raw) {
    await tokenService.logoutCurrent(raw);
  }
  tokenService.clearSessionCookies(res);
  res.json(requestOtpResponseSchema.parse({ message: "Logged out." }));
});

// Log out everywhere (Pitfall 5): bump tokenVersion AND delete every refresh row —
// other devices fail their next requireAuth (ver mismatch) and their refresh dies now.
authRouter.post("/logout-all", requireAuth(), async (req, res) => {
  await tokenService.logoutEverywhere(req.user!.id);
  tokenService.clearSessionCookies(res);
  res.json(
    requestOtpResponseSchema.parse({ message: "Logged out everywhere." }),
  );
});

// --- Google door (16-03) ----------------------------------------------------------------

/**
 * The catch-and-land shape (D-01): user-facing landing classes 302 to the locked code
 * (an OauthLandingCode from the closed shared union — nothing request-controlled
 * interpolates); anything unexpected lands `error`, never a JSON page mid-navigation;
 * if headers already went out, forward — errorHandler's headersSent bail closes the
 * connection instead of double-responding.
 */
function landOauthOrForward(
  res: Response,
  next: NextFunction,
  err: unknown,
): void {
  if (err instanceof googleAuthService.OauthLandingError) {
    res.redirect(`/auth?oauth=${err.landing}`);
    return;
  }
  if (!res.headersSent) {
    res.redirect("/auth?oauth=error");
    return;
  }
  next(err);
}

/** Query params arrive as string | string[] | object — only a plain string counts
 * (anything else fails closed downstream, never crashes the compare). */
function firstQuerystring(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

// /google/start mints the single-use state cookie (from INSIDE the payload, D-02)
// and 302s to Google consent — or lands `unavailable` when the GOOGLE_* trio is
// absent (D-03 inert door: a known SPA state, never a mid-navigation JSON 404, zero
// upstream calls).
authRouter.get("/google/start", (req, res, next) => {
  try {
    res.redirect(googleAuthService.startGoogleAuth(res, req.query.from));
  } catch (err) {
    landOauthOrForward(res, next, err);
  }
});

// /google/callback is verify-otp's convergence twin: consumeGoogleCallback →
// tokenService.issueSession VERBATIM (identical cookies, JWT rotation, per-device
// refresh family — a Google-minted session is byte-indistinguishable from an OTP one)
// → 302 to the state-carried validated from (or /auth/profile when needs-profile).
authRouter.get("/google/callback", async (req, res, next) => {
  try {
    const { user, profileComplete, returnTo } =
      await googleAuthService.consumeGoogleCallback(
        res,
        firstQuerystring(req.query.code),
        firstQuerystring(req.query.state),
        firstQuerystring(req.query.error),
        req.cookies?.[googleAuthService.OAUTH_STATE_COOKIE],
      );
    await tokenService.issueSession(res, user); // ← the seam verify-otp calls
    // AUTH-13 (17-02, Pitfall 5): the incomplete-profile landing is the ONLY
    // carrier across the full-page-load boundary — emit the state-carried
    // return path as a VALIDATED, encoded ?from= on /auth/profile. The route
    // re-validates at emit (the service's re-consume already nulled unsafe
    // values — the deliberate double-guard per T-16-07, T-17-06), so a
    // crafted bypass vector yields the bare landing, never an encoded
    // off-origin Location. No returnTo → the bare /auth/profile,
    // byte-identical with the pre-17-02 emit; the profileComplete branch is
    // untouched ((returnTo ?? "/")). CompleteProfileScreen re-validates at
    // consume (client half of the same discipline).
    res.redirect(
      profileComplete
        ? (returnTo ?? "/")
        : isSafeReturnPath(returnTo)
          ? `/auth/profile?from=${encodeURIComponent(returnTo)}`
          : "/auth/profile",
    );
  } catch (err) {
    landOauthOrForward(res, next, err);
  }
});
