import { Router } from "express";
import { healthResponseSchema } from "@lnm/shared";
import { env } from "../../config/env";
import { prisma } from "../../lib/prisma";

export const healthRouter = Router();

healthRouter.get("/health", async (_req, res) => {
  // Honest health: dbConnected reflects a real round-trip, never a constant.
  let dbConnected = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbConnected = true;
  } catch {
    // probe failed — dbConnected stays false
  }

  // SC1: Zod-validated environment config — validate what you send, too.
  // Booleans and non-secret config fields only; never echo DATABASE_URL/DIRECT_URL (T-01-01).
  res.json(
    healthResponseSchema.parse({
      ok: true,
      service: "@lnm/server",
      nodeEnv: env.NODE_ENV,
      port: env.PORT,
      dbConnected,
      time: new Date().toISOString(),
    }),
  );
});
