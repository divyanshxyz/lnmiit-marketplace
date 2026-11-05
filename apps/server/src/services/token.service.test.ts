import { afterAll, describe, expect, it, vi } from "vitest";
import jwt from "jsonwebtoken";
import type { Response } from "express";
import { env } from "../config/env";
import { prisma } from "../lib/prisma";
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  generateRefreshToken,
  issueSession,
  logoutCurrent,
  logoutEverywhere,
  rotateSession,
  sha256,
  signAccessToken,
} from "./token.service";

// Session service tests over real Neon RefreshToken rows (foundation.db.test.ts
// discipline: unique-suffix fixtures, child-first cleanup). Rotation wire behavior
// (cookie flags, race survival over HTTP) is proven in auth.routes.test.ts; these
// pin the primitives: opaque tokens, HS256-pinned access JWTs, family semantics.

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const emails: string[] = [];
const uniqueEmail = (label: string) => {
  const email = `token-svc-${label}-${suffix}@lnmiit.ac.in`;
  emails.push(email);
  return email;
};

/** Minimal res double that records cookie writes so the suite never needs HTTP here. */
function fakeRes() {
  const cookies: Record<string, string> = {};
  const res = {
    cookie: vi.fn((name: string, value: string) => {
      cookies[name] = value;
    }),
  } as unknown as Response;
  return { res, cookies };
}

afterAll(async () => {
  // RefreshToken cascades on User delete (onDelete: Cascade).
  await prisma.user.deleteMany({ where: { email: { in: emails } } });
  await prisma.$disconnect();
});

describe("generateRefreshToken", () => {
  it("yields 64-char hex opaque tokens — never a JWT — unique per call", () => {
    const a = generateRefreshToken();
    const b = generateRefreshToken();
    expect(a).toMatch(/^[0-9a-f]{64}$/); // crypto.randomBytes(32).toString("hex")
    expect(a).not.toBe(b);
  });
});

describe("signAccessToken", () => {
  it("signs an HS256 JWT carrying sub/ver/role with a 15-minute expiry", () => {
    const token = signAccessToken({
      id: "u1",
      tokenVersion: 3,
      role: "STUDENT",
    });
    const decoded = jwt.decode(token, { complete: true })!;
    expect(decoded.header.alg).toBe("HS256");
    const payload = decoded.payload as Required<jwt.JwtPayload> & {
      ver: number;
      role: string;
    };
    expect(payload.sub).toBe("u1");
    expect(payload.ver).toBe(3);
    expect(payload.role).toBe("STUDENT");
    expect(payload.exp - payload.iat).toBe(900);
    // The same pinned-algorithm verify requireAuth uses round-trips the token.
    expect(() =>
      jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ["HS256"] }),
    ).not.toThrow();
  });
});

describe("issueSession", () => {
  it("creates the first family row (30-day expiry) and sets both cookies", async () => {
    const email = uniqueEmail("issue");
    const user = await prisma.user.create({ data: { email } });
    const { res, cookies } = fakeRes();
    await issueSession(res, user);
    expect(cookies[ACCESS_COOKIE]).toBeTruthy();
    expect(cookies[REFRESH_COOKIE]).toBeTruthy();
    const row = await prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(cookies[REFRESH_COOKIE]) },
    });
    expect(row).not.toBeNull();
    expect(row!.userId).toBe(user.id);
    expect(row!.consumedAt).toBeNull();
    const days = (row!.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
  });
});

describe("rotateSession", () => {
  it("consumes the presented token and mints a successor in the SAME family with a sliding expiry", async () => {
    const email = uniqueEmail("rotate");
    const user = await prisma.user.create({ data: { email } });
    const first = fakeRes();
    await issueSession(first.res, user);
    const initialHash = sha256(first.cookies[REFRESH_COOKIE]);
    const initial = await prisma.refreshToken.findUnique({
      where: { tokenHash: initialHash },
    });
    const second = fakeRes();
    const rotated = await rotateSession(
      second.res,
      first.cookies[REFRESH_COOKIE],
    );
    expect(rotated.id).toBe(user.id);
    const successor = await prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(second.cookies[REFRESH_COOKIE]) },
    });
    expect(successor).not.toBeNull();
    expect(successor!.familyId).toBe(initial!.familyId); // rotation stays in-family
    expect(successor!.tokenHash).not.toBe(initialHash);
    const consumed = await prisma.refreshToken.findUnique({
      where: { tokenHash: initialHash },
    });
    expect(consumed!.consumedAt).not.toBeNull();
  });

  it("throws SESSION_REFRESH_RACE for a just-consumed token and SESSION_INVALID (family revoked) beyond the grace window", async () => {
    const email = uniqueEmail("grace");
    const user = await prisma.user.create({ data: { email } });
    const first = fakeRes();
    await issueSession(first.res, user);
    const raw = first.cookies[REFRESH_COOKIE];
    const hash = sha256(raw);
    const second = fakeRes();
    await rotateSession(second.res, raw); // winner consumes
    // Immediate replay — inside the 45s grace window → race, family untouched.
    await expect(rotateSession(fakeRes().res, raw)).rejects.toMatchObject({
      code: "SESSION_REFRESH_RACE",
    });
    // Backdate past the grace window → theft → whole family revokes.
    await prisma.refreshToken.update({
      where: { tokenHash: hash },
      data: { consumedAt: new Date(Date.now() - 60_000) },
    });
    await expect(rotateSession(fakeRes().res, raw)).rejects.toMatchObject({
      code: "SESSION_INVALID",
    });
    const successor = await prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(second.cookies[REFRESH_COOKIE]) },
    });
    expect(successor!.consumedAt).not.toBeNull(); // family died with the replay
  });
});

describe("banned-user rotation refusal (CR-02 gap closure)", () => {
  it("a banned user with a live refresh row gets 401 SESSION_INVALID — the presented row is consumed, NO successor is minted, no cookies set", async () => {
    const email = uniqueEmail("banned-rotate");
    const user = await prisma.user.create({ data: { email } });
    const first = fakeRes();
    await issueSession(first.res, user);
    const presentedHash = sha256(first.cookies[REFRESH_COOKIE]);
    // tokenVersion NOT bumped — the guard must fire on bannedAt alone, mirroring a
    // raced row whose owner was banned mid-flight: a ver-matching banned user cannot
    // rotate (the ban tx's ver bump handles pre-ban tokens; this is the residue).
    await prisma.user.update({
      where: { id: user.id },
      data: { bannedAt: new Date() },
    });
    const second = fakeRes();
    await expect(
      rotateSession(second.res, first.cookies[REFRESH_COOKIE]),
    ).rejects.toMatchObject({
      status: 401,
      code: "SESSION_INVALID",
    });
    // The zero-successor contract: exactly ONE row remains — the presented row,
    // consumed and never rotated into a successor. The family cannot continue.
    expect(
      await prisma.refreshToken.count({ where: { userId: user.id } }),
    ).toBe(1);
    const presented = await prisma.refreshToken.findUnique({
      where: { tokenHash: presentedHash },
    });
    expect(presented?.consumedAt).not.toBeNull();
    // setSessionCookies was never reached — the res double recorded nothing.
    expect(Object.keys(second.cookies)).toHaveLength(0);
  });
});

describe("logoutCurrent", () => {
  it("revokes the presented token's whole family", async () => {
    const email = uniqueEmail("logout");
    const user = await prisma.user.create({ data: { email } });
    const first = fakeRes();
    await issueSession(first.res, user);
    const row = await prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(first.cookies[REFRESH_COOKIE]) },
    });
    await logoutCurrent(first.cookies[REFRESH_COOKIE]);
    expect(
      await prisma.refreshToken.count({
        where: { familyId: row!.familyId, consumedAt: null },
      }),
    ).toBe(0);
  });

  it("is idempotent for an unknown token", async () => {
    await expect(
      logoutCurrent(generateRefreshToken()),
    ).resolves.toBeUndefined();
  });
});

describe("logoutEverywhere", () => {
  it("bumps tokenVersion AND deletes every refresh row of the user (both kills)", async () => {
    const email = uniqueEmail("logout-all");
    const user = await prisma.user.create({ data: { email } });
    const a = fakeRes();
    const b = fakeRes();
    await issueSession(a.res, user);
    await issueSession(b.res, user); // second device = second family
    await logoutEverywhere(user.id);
    const after = await prisma.user.findUnique({ where: { id: user.id } });
    expect(after!.tokenVersion).toBe(user.tokenVersion + 1);
    expect(
      await prisma.refreshToken.count({ where: { userId: user.id } }),
    ).toBe(0);
  });
});
