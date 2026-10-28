import { Router } from "express";
import { echoRequestSchema, echoResponseSchema } from "@lnm/shared";
import { validate } from "../middleware/validate";

// The SC3 demonstration route: a deliberately invalid body hits validate(), becomes a
// ZodError, and lands as a 422 in the centralized error shape instead of a crash.
export const echoRouter = Router();

echoRouter.post("/echo", validate(echoRequestSchema, "body"), (req, res) => {
  // Validate what you send, same discipline as the health route.
  res.json(echoResponseSchema.parse({ message: req.body.message }));
});
