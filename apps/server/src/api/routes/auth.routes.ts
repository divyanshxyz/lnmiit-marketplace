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
import * as otpService from "../../services/otp.service";
import * as tokenService from "../../services/token.service";

// Auth routes (AUTH-01/02): validate-at-the-edge, orchestrate the service, respond
// through the shared contract. Controllers stay try/catch-free — Express 5 forwards
// rejections to the centralized errorHandler. requireAuth-guarded routes (/me,
// /logout, /logout-all) mount on this router in Task 2.
export const authRouter = Router();

/** Project a DB user row onto the shared session surface (no role/token internals). */
function toSessionUser(user: {
  id: string;
  email: string;
  displayName: string | null;
  hostel: string | null;
  batch: number | null;
}): SessionUser {
  return sessionUserSchema.parse({
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    hostel: user.hostel,
    batch: user.batch,
  });
}

function profileCompleteFor(user: {
  displayName: string | null;
  hostel: string | null;
  batch: number | null;
}): boolean {
  return user.displayName !== null && user.hostel !== null && user.batch !== null;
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
