import express from "express";
import cookieParser from "cookie-parser";
import { echoRouter } from "./api/routes/echo.routes";
import { healthRouter } from "./api/routes/health.routes";
import { authRouter } from "./api/routes/auth.routes";
import { usersRouter } from "./api/routes/users.routes";
import { listingsRouter } from "./api/routes/listings.routes";
import { uploadsRouter } from "./api/routes/uploads.routes";
import { favoritesRouter } from "./api/routes/favorites.routes";
import { chatsRouter } from "./api/routes/chats.routes";
import { reportsRouter } from "./api/routes/reports.routes";
import { adminRouter } from "./api/routes/admin.routes";
import { errorHandler } from "./api/middleware/errorHandler";

export function createApp() {
  const app = express();
  app.use(express.json());
  // Phase 2 sessions (02-04): the cookie jar exists before any auth route reads it.
  app.use(cookieParser());
  app.use("/api", healthRouter);
  app.use("/api", echoRouter);
  app.use("/api/auth", authRouter);
  // AUTH-04 (02-05): profile completion/edit — every route carries requireAuth.
  app.use("/api/users", usersRouter);
  // DISC-01 (03-01): the anonymous-capable browse feed — optionalAuth, never requireAuth.
  app.use("/api/listings", listingsRouter);
  // LIST-01 (03-04): signed-direct-upload signature issuance — every route requireAuth.
  app.use("/api/uploads", uploadsRouter);
  // FAV-01/02 (04-02): the member-only favorites data plane — every route requireAuth.
  app.use("/api/favorites", favoritesRouter);
  // CHAT-01/02 (05-01): the member-only bargaining data plane — every route requireAuth,
  // REST-first persistence (sockets never persist; 05-03 wires the fan-out seam).
  app.use("/api/chats", chatsRouter);
  // SAFE-01 (06-01): the member-only report submission plane — every route requireAuth
  // (D-07 members-only reporting), abuse controls owned by the service + DB layers.
  app.use("/api/reports", reportsRouter);
  // SAFE-02/03 (06-02): the admin moderation plane — requireAuth + requireAdmin at
  // ROUTER level (D-02 server-authoritative: the fresh DB role row is the ONLY
  // authorization input, never the JWT's signed claim).
  app.use("/api/admin", adminRouter);
  // Phase 2: requireAuth middleware slots in here.
  // Registration order is the contract: errorHandler is LAST — Express forwards every
  // thrown/rejected error here. Anything registered after it in later phases is a bug.
  app.use(errorHandler);
  return app;
}
