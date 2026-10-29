import { Router } from "express";
import { profileUpdateSchema, sessionResponseSchema } from "@lnm/shared";
import { validate } from "../middleware/validate";
import { requireAuth } from "../middleware/requireAuth";
import { toSessionUser, profileCompleteFor } from "./auth.routes";
import * as profileService from "../../services/profile.service";

// Users routes (AUTH-04): PUT /users/me behind requireAuth + validate-at-the-edge
// with the SAME shared contract the client's RHF forms use. The update keys on
// req.user.id (never the body — T-02-14); the response is the shared session shape
// so the client's setSession works unchanged (complete-at-signup, D-04).
export const usersRouter = Router();

usersRouter.put(
  "/me",
  requireAuth(),
  validate(profileUpdateSchema, "body"),
  async (req, res) => {
    const updated = await profileService.updateProfile(
      req.user!.id,
      req.body as typeof profileUpdateSchema._output,
    );
    res.json(
      sessionResponseSchema.parse({
        user: toSessionUser(updated),
        profileComplete: profileCompleteFor(updated),
      }),
    );
  },
);
