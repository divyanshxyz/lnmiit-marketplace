import type { RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { env } from "../../config/env";
import { prisma } from "../../lib/prisma";
import { ACCESS_COOKIE } from "../../services/token.service";
import { AppError } from "./appError";

// requireAuth (AUTH-02/03, Pattern 3): the per-route guard every protected route
// rides. Skeleton is validate.ts's exactly — arrow-factory returning RequestHandler,
// failure = next(err), success = mutate req + next(); the middleware body stays
// try/catch-free (the JWT verify's own try/catch lives in the helper below and
// collapses every failure class — missing/expired/bad-signature/wrong-alg — into one
// 401 UNAUTHORIZED, the client's 02-05 refresh trigger).

declare module "express-serve-static-core" {
  interface Request {
    /** Attached by requireAuth on success — the fresh DB user row. */
    user?: {
      id: string;
      email: string;
      displayName: string | null;
      hostel: string | null;
      batch: number | null;
      role: string;
      tokenVersion: number;
    };
  }
}

/**
 * HS256-pinned verify (T-02-11: never accept the default algorithm list — algorithm
 * confusion is a kill class). Returns null for every invalid token so the middleware
 * itself needs no try/catch.
 *
 * Exported from 05-03: the socket handshake middleware (sockets/socketAuth.ts) shares
 * this ONE implementation — REST and the socket door verify identically, so the
 * HS256 pin and every failure class collapse the same way in both places.
 */
export function verifyAccessToken(token: string): jwt.JwtPayload | null {
  try {
    return jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ["HS256"],
    }) as jwt.JwtPayload;
  } catch {
    return null; // expired / bad signature / malformed — all one 401
  }
}

/**
 * verify JWT (signature + expiry, HS256 pinned) → load the user → reject when
 * user.tokenVersion !== token ver (the Phase 6 ban + logout-all kill WITHIN the
 * access-token lifetime; do not trust the JWT alone) or when user.bannedAt is set
 * (the CR-02 residue kill — see the guard below) → attach req.user. One indexed
 * DB read per request — the documented cost, correct at campus scale.
 */
export const requireAuth = (): RequestHandler => async (req, _res, next) => {
  const token = req.cookies?.[ACCESS_COOKIE];
  const decoded = token ? verifyAccessToken(token) : null;
  if (!decoded?.sub) {
    next(new AppError(401, "UNAUTHORIZED", "Sign in to continue."));
    return;
  }
  const user = await prisma.user.findUnique({
    where: { id: String(decoded.sub) },
  });
  if (!user || user.tokenVersion !== decoded.ver) {
    next(new AppError(401, "UNAUTHORIZED", "Sign in to continue."));
    return;
  }
  // CR-02 gap closure (SAFE-03/D-10): the fresh row is in hand and a ban must kill
  // access tokens whose ver still matches (raced post-purge tokens); the ban tx's
  // tokenVersion bump handles pre-ban tokens, this guard handles the residue.
  if (user.bannedAt) {
    next(new AppError(401, "UNAUTHORIZED", "Sign in to continue."));
    return;
  }
  req.user = user;
  next();
};
