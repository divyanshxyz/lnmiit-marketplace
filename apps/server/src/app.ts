import express from "express";
import { echoRouter } from "./api/routes/echo.routes";
import { healthRouter } from "./api/routes/health.routes";
import { errorHandler } from "./api/middleware/errorHandler";

export function createApp() {
  const app = express();
  app.use(express.json());
  app.use("/api", healthRouter);
  app.use("/api", echoRouter);
  // Phase 2: requireAuth middleware slots in here.
  // Registration order is the contract: errorHandler is LAST — Express forwards every
  // thrown/rejected error here. Anything registered after it in later phases is a bug.
  app.use(errorHandler);
  return app;
}
