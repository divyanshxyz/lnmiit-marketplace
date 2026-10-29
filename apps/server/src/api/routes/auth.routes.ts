import { Router } from "express";
import {
  requestOtpResponseSchema,
  requestOtpSchema,
  sessionResponseSchema,
  verifyOtpSchema,
} from "@lnm/shared";
import { validate } from "../middleware/validate";
import * as otpService from "../../services/otp.service";

// Auth routes (AUTH-01): validate-at-the-edge, orchestrate the service, respond
// through the shared contract. Controllers stay try/catch-free — Express 5 forwards
// rejections to the centralized errorHandler. Session routes (refresh/logout/me)
// mount on this same router in 02-04.
export const authRouter = Router();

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

// No cookies this plan — 02-04 extends this same handler to issue the first session
// family and set cookies (the service already returns exactly the data it needs).
authRouter.post(
  "/verify-otp",
  validate(verifyOtpSchema, "body"),
  async (req, res) => {
    const { user, profileComplete } = await otpService.verifyOtp(
      req.body.email,
      req.body.code,
      req.ip ?? "",
    );
    res.json(sessionResponseSchema.parse({ user, profileComplete }));
  },
);
