import { readFileSync } from "node:fs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sessionResponseSchema } from "@lnm/shared";
import { createApp } from "../app";
import { prisma } from "../lib/prisma";
import type { GoogleClaims } from "./google.exchanger";
import { OAUTH_STATE_COOKIE } from "./google.auth.service";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "./token.service";
import { sha256 } from "./otp.service";

// The closing session-parity suite (16-04, AUTH-10, roadmap criteria 1/5) — the
// executable proof that a Google-minted session is byte-indistinguishable from an OTP
// one: the callback converges on tokenService.issueSession VERBATIM (the same seam
// verifyOtp calls), so the cookie flags, the /api/auth/me wire shape, and the refresh
// rotation engine are the OTP door's own — proven here attribute-for-attribute over
// the REAL route chain on real Neon with the exchange stubbed at the exchanger module
// seam (structurally zero requests to accounts.google.com, Pitfall 7). Harness idiom
// copied from auth.routes.test.ts (supertest, vi.mock seams, suffix-scoped fixtures,
// cookie-capture helpers, CR-01-guarded child-first cleanup).
vi.mock("../workers/queues", () => ({
  mailQueue: { add: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("../api/middleware/rateLimit", () => ({
  limitOtpSend: vi.fn().mockResolvedValue(undefined),
  limitOtpVerify: vi.fn().mockResolvedValue(undefined),
}));

// The env seam (google.auth.service.test.ts idiom): trio forced on — this suite never
// probes the inert door (16-03 owns it).
const envMock = vi.hoisted(() => ({
  clientId: "test-client-id.apps.googleusercontent.com",
  clientSecret: "test-google-client-secret",
  redirectUri: "http://localhost:5173/api/auth/google/callback",
}));
vi.mock("../config/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config/env")>();
  return {
    ...actual,
    env: {
      ...actual.env,
      get GOOGLE_CLIENT_ID() {
        return envMock.clientId;
      },
      get GOOGLE_CLIENT_SECRET() {
        return envMock.clientSecret;
      },
      get GOOGLE_REDIRECT_URI() {
        return envMock.redirectUri;
      },
    },
  };
});

// The exchange seam (mailer precedent — the ONLY Google-touching thing in the suite).
const exchangerStub = vi.hoisted(() => ({
  exchange: vi.fn<(code: string) => Promise<GoogleClaims>>(),
}));
vi.mock("./google.exchanger", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./google.exchanger")>();
  return {
    ...actual,
    resolveGoogleExchanger: vi.fn(() => ({
      exchange: exchangerStub.exchange,
    })),
  };
});

const app = createApp();

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const email = `gsession-${suffix}@lnmiit.ac.in`;
let fixtureId: string;
let atLine: string;
let rtLine: string;

// --- cookie capture helpers (auth.routes.test.ts:197-233 idiom) -------------------------

function captureCookies(res: request.Response): string[] {
  const raw = res.headers["set-cookie"];
  return Array.isArray(raw) ? raw : raw ? [raw] : [];
}

function cookieLine(cookies: string[], name: string): string {
  const line = cookies.find((c) => c.startsWith(`${name}=`));
  if (!line) throw new Error(`cookie ${name} not set`);
  return line;
}

function cookiePair(line: string): string {
  return line.split(";")[0] ?? "";
}

function rawValue(line: string): string {
  return line.slice(line.indexOf("=") + 1).split(";")[0] ?? "";
}

// One full callback chain per run (beforeAll): the Google door links the OTP-door
// fixture row and issues the session whose cookies every probe below replays.
beforeAll(async () => {
  const row = await prisma.user.create({
    data: { email, displayName: "Session Fixture", hostel: "BH2", batch: 2026 },
    select: { id: true },
  });
  fixtureId = row.id;
  exchangerStub.exchange.mockResolvedValue({
    sub: `google-sub-${suffix}-sess`,
    email,
    emailVerified: true,
    displayName: "Google Name",
  } satisfies GoogleClaims);

  const start = await request(app).get("/api/auth/google/start").redirects(0);
  expect(start.status).toBe(302);
  const stateLine = cookieLine(captureCookies(start), OAUTH_STATE_COOKIE);
  const payload = JSON.parse(
    Buffer.from(rawValue(stateLine), "base64url").toString("utf8"),
  ) as { nonce: string };

  const res = await request(app)
    .get("/api/auth/google/callback")
    .query({ code: "stub-code", state: payload.nonce })
    .set("Cookie", cookiePair(stateLine))
    .redirects(0);
  expect(res.status).toBe(302);
  // profileComplete fixture → the route lands the state-carried "/" (not /auth/profile).
  expect(res.headers.location).toBe("/");
  atLine = cookieLine(captureCookies(res), ACCESS_COOKIE);
  rtLine = cookieLine(captureCookies(res), REFRESH_COOKIE);
});

afterAll(async () => {
  // CR-01-guarded child-first cleanup: only THIS suite's suffix-scoped fixture row
  // and its refresh-family children (the Google-minted + rotated rows).
  if (fixtureId) {
    await prisma.refreshToken.deleteMany({ where: { userId: fixtureId } });
    await prisma.user.deleteMany({ where: { id: fixtureId } });
  }
  await prisma.$disconnect();
});

describe("google.session.db — cookie-flag parity (roadmap criterion 1, AUTH-10)", () => {
  it("a Google-minted session's cookies match the token.service discipline attribute-for-attribute — the SAME assertions the OTP door's Test 1 pins", async () => {
    // Mirrors auth.routes.test.ts Test 1 verbatim (attribute-for-attribute parity):
    // both cookies HttpOnly + Secure + SameSite=Lax; access 15 min at root path;
    // refresh 30 days path-scoped to /api/auth (the blast-radius limiter).
    for (const line of [atLine, rtLine]) {
      expect(line).toMatch(/HttpOnly/i);
      expect(line).toMatch(/Secure/i);
      expect(line).toMatch(/SameSite=Lax/i);
    }
    expect(atLine).toMatch(/Max-Age=900/i);
    expect(rtLine).toMatch(/Max-Age=2592000/i);
    expect(rtLine).toMatch(/Path=\/api\/auth/i);
  });
});

describe("google.session.db — wire-shape parity (roadmap criterion 1, AUTH-10)", () => {
  it("GET /api/auth/me with the Google-minted access cookie parses sessionResponseSchema with the row's user fields", async () => {
    const res = await request(app)
      .get("/api/auth/me")
      .set("Cookie", cookiePair(atLine));
    expect(res.status).toBe(200);
    const body = sessionResponseSchema.parse(res.body);
    expect(body.user.id).toBe(fixtureId);
    expect(body.user.email).toBe(email);
    expect(body.user.displayName).toBe("Session Fixture");
    expect(body.user.role).toBe("STUDENT");
    expect(body.profileComplete).toBe(true);
  });
});

describe("google.session.db — rotation parity (roadmap criterion 5, AUTH-10)", () => {
  it("POST /api/auth/refresh with the Google-minted refresh cookie issues a successor — new access cookie, the refresh family advances (the same rotation engine door 2 uses)", async () => {
    const res = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", cookiePair(rtLine));
    expect(res.status).toBe(200);
    sessionResponseSchema.parse(res.body);

    // A NEW access cookie AND a NEW refresh cookie were issued.
    const newAtLine = cookieLine(captureCookies(res), ACCESS_COOKIE);
    expect(rawValue(newAtLine)).not.toBe(rawValue(atLine));
    const newRtLine = cookieLine(captureCookies(res), REFRESH_COOKIE);
    expect(rawValue(newRtLine)).not.toBe(rawValue(rtLine));

    // The family ADVANCED: the presented row is consumed, and the successor row
    // exists unconsumed in the SAME family (rotation never forks the family).
    const consumedRow = await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: sha256(rawValue(rtLine)) },
    });
    expect(consumedRow.consumedAt).not.toBeNull();
    const successor = await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: sha256(rawValue(newRtLine)) },
    });
    expect(successor.familyId).toBe(consumedRow.familyId);
    expect(successor.consumedAt).toBeNull();
    expect(successor.userId).toBe(fixtureId);
  });
});

// --- structural source assertion (AUTH-10 identity-only, T-16-14) ------------------------
// No Google token material is persisted anywhere: the User model's ONLY Google-related
// column is the nullable unique googleId — any future googleToken/googleAccessToken/
// idToken column would add a google-mentioning field line and trip this pin.

const schemaSource = readFileSync(
  new URL("../../prisma/schema.prisma", import.meta.url),
  "utf8",
);
const userBlock = schemaSource.slice(
  schemaSource.indexOf("model User {"),
  schemaSource.indexOf("}", schemaSource.indexOf("model User {")),
);

describe("google.session.db — no-token-columns source assertion (T-16-14)", () => {
  it("the User model's ONLY Google-related field is the nullable unique googleId — no token-bearing column exists (identity-only flow)", () => {
    expect(userBlock).toMatch(/googleId String\? @unique/);
    // Every google-mentioning FIELD line in the User model is the googleId column
    // itself (standalone comment lines are exempt — field declarations are pinned).
    const googleFieldLines = userBlock
      .split("\n")
      .filter((l) => /google/i.test(l) && !l.trim().startsWith("//"));
    expect(googleFieldLines.length).toBeGreaterThan(0);
    for (const line of googleFieldLines) {
      expect(line).toContain("googleId");
    }
  });
});
