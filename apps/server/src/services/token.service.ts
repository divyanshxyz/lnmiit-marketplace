import { randomBytes, randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import type { Response } from "express";
import { env } from "../config/env";
import { prisma } from "../lib/prisma";
import { AppError } from "../api/middleware/appError";
import * as refreshRepo from "../repositories/refreshToken.repo";
import { sha256 } from "./otp.service";

// Session engine (AUTH-02, 02-RESEARCH Pattern 3): 15-min HS256 access JWT + 30-day
// sliding opaque refresh family, both in httpOnly cookies. Rotation delegates EVERY
// row mutation to refreshToken.repo's atomic conditional writes — no check-then-write
// anywhere in this service. sha256 has one home (otp.service) — imported, re-exported.

export { sha256 };

export const ACCESS_COOKIE = "mp_at";
export const REFRESH_COOKIE = "mp_rt";

const ACCESS_TTL_MS = 15 * 60 * 1000; // 15-minute access tokens
const REFRESH_TTL_MS = 30 * 24 * 3600 * 1000; // 30-day refresh, sliding from last use (D-03)
/**
 * Grace window (A5 midpoint, research-locked 30-60s band): two tabs share one cookie
 * jar, so a genuinely concurrent double-refresh of the same token is NORMAL, not
 * theft — race-losers get SESSION_REFRESH_RACE and the client silently retries with
 * the winner's cookie. Only replay LONG AFTER consumption (beyond this window) is
 * theft, and revokes the whole family.
 */
const GRACE_MS = 45_000;

/** The principal fields the session engine needs from any user row. */
export type SessionPrincipal = {
  id: string;
  tokenVersion: number;
  role: string;
};

/** Opaque 32-byte random refresh token (hex) — never a JWT (Alternatives-Considered). */
export function generateRefreshToken(): string {
  return randomBytes(32).toString("hex");
}

/** 15-min access JWT — HS256 pinned at SIGN (verify pins it again in requireAuth). */
export function signAccessToken(user: SessionPrincipal): string {
  return jwt.sign(
    { sub: user.id, ver: user.tokenVersion, role: user.role },
    env.JWT_ACCESS_SECRET,
    { expiresIn: "15m", algorithm: "HS256" },
  );
}

// Cookie flags per Pattern 3: httpOnly + secure + sameSite=lax. Dev is same-origin
// via the Vite proxy and browsers exempt Secure on localhost, so secure:true is
// unconditional (no env-conditional flags). The refresh cookie's path scoping is the
// load-bearing part — it rides ONLY /api/auth routes (Pitfall 5 blast-radius limiter).
function setSessionCookies(
  res: Response,
  accessToken: string,
  rawRefresh: string,
) {
  res.cookie(ACCESS_COOKIE, accessToken, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    maxAge: ACCESS_TTL_MS,
  });
  res.cookie(REFRESH_COOKIE, rawRefresh, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/api/auth",
    maxAge: REFRESH_TTL_MS,
  });
}

/** Clear both cookies with the exact flags they were set with (path must match). */
export function clearSessionCookies(res: Response) {
  res.clearCookie(ACCESS_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
  });
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/api/auth",
  });
}

/**
 * verify-otp success: mint the FIRST family of the user's device (new familyId) plus
 * the first access token, and set both cookies.
 */
export async function issueSession(res: Response, user: SessionPrincipal) {
  const accessToken = signAccessToken(user);
  const raw = generateRefreshToken();
  await refreshRepo.createSuccessor({
    userId: user.id,
    familyId: randomUUID(),
    tokenHash: sha256(raw),
    expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
  });
  setSessionCookies(res, accessToken, raw);
}

/**
 * Rotation (the load-bearing algorithm): consumeToken's conditional updateMany is the
 * ONLY serialization point. count 0 → the presented token was already consumed: a
 * replay within GRACE_MS is the two-tab race (SESSION_REFRESH_RACE, family lives);
 * beyond it, theft — revoke the whole family (SESSION_INVALID). count 1 → winner:
 * load the user FRESH (the refresh path's tokenVersion checkpoint, Pitfall 7 — the
 * new access token is always signed from the DB's current tokenVersion, so a bumped
 * version never propagates into a new session), refuse a banned user BEFORE any
 * successor write (the CR-02 closure — a post-purge raced row can never rotate),
 * create the sliding successor, re-set both cookies, return the user.
 */
export async function rotateSession(
  res: Response,
  rawToken: string,
): Promise<
  SessionPrincipal & {
    email: string;
    displayName: string | null;
    hostel: string | null;
    batch: number | null;
  }
> {
  const now = new Date();
  const tokenHash = sha256(rawToken);

  const consumed = await refreshRepo.consumeToken(tokenHash, now);
  if (consumed.count === 0) {
    const row = await refreshRepo.findByHash(tokenHash);
    if (
      row?.consumedAt &&
      now.getTime() - row.consumedAt.getTime() < GRACE_MS
    ) {
      // (a) two-tab race — normal, the client retries with the winner's cookie.
      throw new AppError(
        401,
        "SESSION_REFRESH_RACE",
        "Session was refreshed concurrently. Retry once with the new session.",
      );
    }
    // (b) theft — kill every live token of the family.
    await refreshRepo.revokeFamily(row?.familyId ?? "", now);
    throw new AppError(
      401,
      "SESSION_INVALID",
      "Session is no longer valid. Sign in again.",
    );
  }

  // Winner — the consume marked the row; read it back for userId/familyId.
  const consumedRow = await refreshRepo.findByHash(tokenHash);
  if (!consumedRow) {
    throw new AppError(
      401,
      "SESSION_INVALID",
      "Session is no longer valid. Sign in again.",
    );
  }
  // Fresh DB read: the user record drives BOTH the Pitfall 7 tokenVersion checkpoint
  // (the signed ver is always the current value) and the new access token's claims.
  const user = await prisma.user.findUnique({
    where: { id: consumedRow.userId },
  });
  if (!user) {
    throw new AppError(
      401,
      "SESSION_INVALID",
      "Session is no longer valid. Sign in again.",
    );
  }
  // CR-02 gap closure (SAFE-03/D-10): a refresh row minted after the ban purge (a
  // verify-otp or /api/auth/refresh that raced the ban commit) must never rotate; the
  // refusal burns the presented row (already consumed by consumeToken) and mints NO
  // successor, while requireAuth's bannedAt guard kills any access token minted in
  // the race window — no self-sustaining session path remains. The refusal sits AFTER
  // the fresh read precisely so the check sees the CURRENT bannedAt, and BEFORE any
  // successor write so the family can never continue.
  if (user.bannedAt) {
    throw new AppError(
      401,
      "SESSION_INVALID",
      "Session is no longer valid. Sign in again.",
    );
  }

  const raw = generateRefreshToken();
  await refreshRepo.createSuccessor({
    userId: user.id,
    familyId: consumedRow.familyId,
    tokenHash: sha256(raw),
    expiresAt: new Date(now.getTime() + REFRESH_TTL_MS), // sliding 30 days from NOW
  });
  setSessionCookies(res, signAccessToken(user), raw);
  return user;
}

// --- Logout (AUTH-03, D-03) -------------------------------------------------------------

/**
 * Logout on one device: revoke ONLY the presented token's family (each device owns
 * its own family, so other devices are untouched). Idempotent — an unknown/expired
 * token simply has nothing to revoke.
 */
export async function logoutCurrent(rawToken: string): Promise<void> {
  const row = await refreshRepo.findByHash(sha256(rawToken));
  if (row) {
    await refreshRepo.revokeFamily(row.familyId, new Date());
  }
}

/**
 * Log out everywhere (Pitfall 5): BOTH kills together — tokenVersion bump (every
 * access token dies at its next requireAuth via the ver mismatch) AND deleteMany of
 * every refresh row (refresh dies immediately). The refresh path's fresh user read
 * also stops a post-bump token from minting new access tokens (Pitfall 7).
 */
export async function logoutEverywhere(userId: string): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: { tokenVersion: { increment: 1 } },
  });
  await refreshRepo.deleteAllForUser(userId);
}
