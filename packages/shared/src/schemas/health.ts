import { z } from "zod";

// The shared health contract (SC1): every layer speaks this exact shape.
export const healthResponseSchema = z.object({
  ok: z.boolean(),
  service: z.string(),
  nodeEnv: z.enum(["development", "test", "production"]),
  port: z.number().int().positive(),
  dbConnected: z.boolean(),
  time: z.iso.datetime(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
