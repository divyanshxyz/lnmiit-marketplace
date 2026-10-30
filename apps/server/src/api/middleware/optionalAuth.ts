import type { RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { env } from "../../config/env";
import { prisma } from "../../lib/prisma";
import { ACCESS_COOKIE } from "../../services/token.service";

// optionalAuth (DISC-01/DISC-05, 03-01): the NEVER-REJECTING mirror of requireAuth for
// anonymous-capable reads. Same HS256-pinned verify helper shape, same fresh DB read,
// same `user && user.tokenVersion === decoded.ver` check (never trust the JWT alone) —
// but there is no reject path: a missing cookie, invalid/expired token, unknown user,
// or tokenVersion mismatch all fall through to next() with req.user left UNSET.
// Anonymous is a valid state for /api/listings GET routes (DISC-01/DISC-03 per D-03);
// the server re-checks everything on writes via requireAuth (UX-only client guards).
// req.user's type comes from requireAuth's module augmentation (hostel: string | null —
// DISC-05 feeds it to the hostel-first interleave).

/**
 * HS256-pinned verify (same shape as requireAuth's helper — algorithm confusion is a
 * kill class, T-02-11). Returns null for every invalid token so the middleware needs
 * no try/catch.
 */
function verifyAccessToken(token: string): jwt.JwtPayload | null {
  try {
    return jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ["HS256"],
    }) as jwt.JwtPayload;
  } catch {
    return null; // expired / bad signature / malformed — all one anonymous fall-through
  }
}

export const optionalAuth = (): RequestHandler => async (req, _res, next) => {
  const token = req.cookies?.[ACCESS_COOKIE];
  const decoded = token ? verifyAccessToken(token) : null;
  if (decoded?.sub) {
    const user = await prisma.user.findUnique({
      where: { id: String(decoded.sub) },
    });
    if (user && user.tokenVersion === decoded.ver) {
      req.user = user;
    }
  }
  next();
};
