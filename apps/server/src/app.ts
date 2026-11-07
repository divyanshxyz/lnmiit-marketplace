import { errorResponseSchema } from "@lnm/shared";
import express from "express";
import cookieParser from "cookie-parser";
import path from "node:path";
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
import { env } from "./config/env";

export function createApp() {
  const app = express();
  // Phase 7 (07-01, T-07-01/T-07-02): behind the host ingress exactly ONE proxy hop
  // terminates X-Forwarded-For. Trusting exactly 1 makes req.ip the real client IP for
  // the per-IP OTP rate windows in auth.routes.ts (request-otp/verify-otp pass
  // `req.ip ?? ""` into otpService). NEVER `true`: an over-trusting proxy lets clients
  // spoof X-Forwarded-For and bypass the per-IP OTP limits; without it every student
  // shares the ingress IP bucket (campus-wide 429s).
  if (env.NODE_ENV === "production") {
    app.set("trust proxy", 1);
  }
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
  // Phase 7 (07-01, D-03 same-origin production serving): the built SPA is served from
  // the SAME origin, AFTER every /api router and BEFORE errorHandler (route order is the
  // contract). Gated on the optional STATIC_ROOT env key AND production — absent (dev)
  // means statics are never mounted and the Vite proxy flow is byte-for-byte unchanged.
  // fallthrough stays at its default true (that fallthrough is what feeds the fallback)
  // and no dotfiles option is passed (Express 5 defaults to "ignore" — nothing in the
  // built dist needs dotfiles and the default closes a read surface).
  // /socket.io/* never reaches this chain: engine.io attaches at the http.Server level
  // before Express sees the request, so this catch-all cannot shadow the handshake.
  if (env.NODE_ENV === "production" && env.STATIC_ROOT !== undefined) {
    const staticRoot = env.STATIC_ROOT;
    app.use(express.static(staticRoot));
    // Express 5 constraints (research-verified, load-bearing): the wildcard MUST be the
    // named form /{*splat} — app.get("*") throws at boot on path-to-regexp v8 (Pitfall 2),
    // and bare /*splat does not match "/" while /{*splat} does.
    app.get("/{*splat}", (req, res) => {
      // Unmatched /api/* paths keep the shared JSON error contract — an HTML response
      // would break apiFetch's errorResponseSchema.parse (Pitfall 3, T-07-03). Same
      // construction errorHandler's sendError builds.
      if (req.path === "/api" || req.path.startsWith("/api/")) {
        res.status(404).json(
          errorResponseSchema.parse({
            error: { code: "NOT_FOUND", message: "Not found" },
          }),
        );
        return;
      }
      // Deep link (no matching file): the SPA shell resolves the client route.
      res.sendFile(path.join(staticRoot, "index.html"));
    });
  }
  // Phase 2: requireAuth middleware slots in here.
  // Registration order is the contract: errorHandler is LAST — Express forwards every
  // thrown/rejected error here. Anything registered after it in later phases is a bug.
  app.use(errorHandler);
  return app;
}
