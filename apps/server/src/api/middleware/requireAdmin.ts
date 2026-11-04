import type { RequestHandler } from "express";
import { AppError } from "./appError";

// requireAdmin (SAFE-02/D-02, 06-02): the admin role gate composes AFTER requireAuth
// on every /api/admin route — wired once at the ROUTER level in admin.routes.ts (the
// documented deviation from the per-route favorites style: every admin route shares
// the same guard chain).
//
// ANTI-PATTERN RULE (T-06-04): NEVER authorize off the JWT's signed `role` claim.
// requireAuth deliberately re-reads the user row from the DB on EVERY request and
// attaches that FRESH row to req.user — the role check below consumes req.user.role
// from that read and nothing else. A demoted (or promoted) role therefore takes
// effect on the very next request, and a forged or stale signed claim can never
// grant admin access.
//
// Shape: requireAuth's arrow-factory mirror (requireAuth.ts:55-71) — failure =
// next(new AppError(...)), success = next(). No DB read of its own: it composes after
// requireAuth, so req.user is already the fresh row (one authorization read per
// request total, not two).

export const requireAdmin = (): RequestHandler => (req, _res, next) => {
  if (req.user?.role !== "ADMIN") {
    next(new AppError(403, "FORBIDDEN", "Admin access required."));
    return;
  }
  next();
};
