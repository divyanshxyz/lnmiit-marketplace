import { z } from "zod";

// Echo contract for the SC3 demonstration route (POST /api/echo): a deliberately
// invalid body must land as a 422 in the shared error shape, not a crash.
// Same discipline as the health route — validate what you send.

export const echoRequestSchema = z.object({
  message: z.string().min(1).max(280),
});

export const echoResponseSchema = z.object({
  message: z.string(),
});
