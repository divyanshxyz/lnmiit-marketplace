import express from "express";
import { healthRouter } from "./api/routes/health.routes";

export function createApp() {
  const app = express();
  app.use(express.json());
  app.use("/api", healthRouter);
  // Phase 2: requireAuth middleware slots in here.
  return app;
}
