import { Router } from "express";
import {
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

// Auth routes (AUTH-01/02): validate-at-the-edge, orchestrate the service, respond
// through the shared contract. Controllers stay try/catch-free — Express 5 forwards
// rejections to the centralized errorHandler. requireAuth-guarded routes (/me,
// /logout, /logout-all) mount on this router in Task 2.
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
