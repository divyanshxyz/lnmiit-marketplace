import { afterAll, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { prisma } from "../../lib/prisma";
import { ACCESS_COOKIE, signAccessToken } from "../../services/token.service";
import { AppError } from "./appError";
import { requireAuth } from "./requireAuth";

// requireAuth middleware suite (CR-02 gap closure, SAFE-03/D-10): the ban tx's
// tokenVersion bump kills pre-ban access tokens via the ver mismatch; this suite pins
// the OTHER half — the bannedAt guard that kills access tokens whose ver STILL
// matches (a raced post-purge token's residue) — while proving the happy path and the
// ver-mismatch rejection are untouched. Real Neon, unique-suffix fixtures, child-first
// cleanup (token.service.test.ts house style). The handler is exercised directly: no
// HTTP — a minimal req carrying the access cookie, an empty res double, a vi.fn() next.

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const emails: string[] = [];
const uniqueEmail = (label: string) => {
  const email = `require-auth-${label}-${suffix}@lnmiit.ac.in`;
  emails.push(email);
  return email;
};

function handlerReq(token: string) {
  return { cookies: { [ACCESS_COOKIE]: token } } as unknown as Request;
}

const handlerRes = {} as unknown as Response;

afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { in: emails } } });
  await prisma.$disconnect();
});

describe("requireAuth (SAFE-03/D-10 bannedAt guard)", () => {
  it("happy path: a valid ver-matching token attaches the fresh user and calls next with no error", async () => {
    const email = uniqueEmail("happy");
    const user = await prisma.user.create({ data: { email } });
    const token = signAccessToken({
      id: user.id,
      tokenVersion: user.tokenVersion,
      role: user.role,
    });
    const req = handlerReq(token);
    const next = vi.fn();
    await requireAuth()(req, handlerRes, next);
    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith(); // no error argument
    expect((req as Request & { user?: { id: string } }).user?.id).toBe(user.id);
  });

  it("banned, ver still matching: rejected 401 UNAUTHORIZED with the generic copy — req.user stays unset (the raced post-purge residue)", async () => {
    const email = uniqueEmail("banned");
    const user = await prisma.user.create({ data: { email } });
    const token = signAccessToken({
      id: user.id,
      tokenVersion: user.tokenVersion,
      role: user.role,
    });
    // The adversarial shape: bannedAt set WITHOUT touching tokenVersion — the ver
    // still matches, so ONLY the bannedAt guard can refuse (CR-02). The failure class
    // is exactly the sibling branches': no ban-state leak on the API surface.
    await prisma.user.update({
      where: { id: user.id },
      data: { bannedAt: new Date() },
    });
    const req = handlerReq(token);
    const next = vi.fn();
    await requireAuth()(req, handlerRes, next);
    expect(next).toHaveBeenCalledOnce();
    const err = next.mock.calls[0][0] as AppError;
    expect(err).toBeInstanceOf(AppError);
    expect(err.status).toBe(401);
    expect(err.code).toBe("UNAUTHORIZED");
    expect(err.message).toBe("Sign in to continue.");
    expect((req as Request & { user?: unknown }).user).toBeUndefined();
  });

  it("ver mismatch still rejected 401 UNAUTHORIZED (regression anchor — the tokenVersion kill is unregressed)", async () => {
    const email = uniqueEmail("ver");
    const user = await prisma.user.create({ data: { email } });
    const token = signAccessToken({
      id: user.id,
      tokenVersion: user.tokenVersion,
      role: user.role,
    });
    await prisma.user.update({
      where: { id: user.id },
      data: { tokenVersion: { increment: 1 } },
    });
    const req = handlerReq(token);
    const next = vi.fn();
    await requireAuth()(req, handlerRes, next);
    expect(next).toHaveBeenCalledOnce();
    const err = next.mock.calls[0][0] as AppError;
    expect(err).toBeInstanceOf(AppError);
    expect(err.status).toBe(401);
    expect(err.code).toBe("UNAUTHORIZED");
    expect(err.message).toBe("Sign in to continue.");
  });
});
