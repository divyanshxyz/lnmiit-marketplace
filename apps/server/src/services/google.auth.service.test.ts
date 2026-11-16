import { randomBytes } from "node:crypto";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BANNED_OTP_COPY,
  CAMPUS_GATE_COPY,
  sessionResponseSchema,
} from "@lnm/shared";
import { createApp } from "../app";
import { prisma } from "../lib/prisma";
import { OAUTH_STATE_COOKIE, OauthLandingError } from "./google.auth.service";
import type { GoogleClaims } from "./google.exchanger";

// Google auth door (16-03) — the phase TRACER suite: one happy path wired through
// every layer (state cookie → exchange seam → claims gate → first-time link →
// issueSession → 302), proven over the real Neon dev branch with the exchange
// stubbed at the exchanger module. Harness idiom copied from auth.routes.test.ts
// (supertest against createApp, suffix-scoped fixture emails, child-first afterAll
// cleanup, cookie-capture helpers). Structurally ZERO requests to accounts.google.com
// (Pitfall 7): the stub is a vi.mock seam, never mocked fetch, never fake JWKS.

// Same isolation rule as auth.routes.test.ts: the real shared queues/limiters are
// owned by the worker + limiter suites — stub both producer seams here.
vi.mock("../workers/queues", () => ({
  mailQueue: { add: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("../api/middleware/rateLimit", () => ({
  limitOtpSend: vi.fn().mockResolvedValue(undefined),
  limitOtpVerify: vi.fn().mockResolvedValue(undefined),
}));

// The env seam (otp.service.test.ts idiom): the REAL parsed .env object spreads first
// (every other key stays live), and the GOOGLE_* trio + ADMIN_EMAILS become getters
// over a hoisted holder the probes mutate. Default trioOn=false keeps the inert-door
// probes deterministic regardless of the host .env (which carries the real trio).
const envMock = vi.hoisted(() => ({
  trioOn: false,
  allowlist: [] as string[],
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
        return envMock.trioOn ? envMock.clientId : undefined;
      },
      get GOOGLE_CLIENT_SECRET() {
        return envMock.trioOn ? envMock.clientSecret : undefined;
      },
      get GOOGLE_REDIRECT_URI() {
        return envMock.trioOn ? envMock.redirectUri : undefined;
      },
      get ADMIN_EMAILS() {
        return envMock.allowlist;
      },
    },
  };
});

// The exchange seam (mailer precedent): the module is mocked with importOriginal so
// the REAL buildConsentUrl stays live (the consent-URL probes below pin the actual
// library construction — scope trio, select_account, no offline flag, no hd) while
// resolveGoogleExchanger is overridden to return the claim stub. The stub is the ONLY
// Google-touching thing in the suite.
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
const usedEmails: string[] = [];
const addEmail = (email: string) => {
  if (!usedEmails.includes(email)) usedEmails.push(email);
  return email;
};

afterAll(async () => {
  // Child-first cleanup: RefreshToken rows reference Users (googleId-bearing rows are
  // the same User rows — deleted here).
  await prisma.refreshToken.deleteMany({
    where: { user: { email: { in: usedEmails } } },
  });
  await prisma.user.deleteMany({ where: { email: { in: usedEmails } } });
  await prisma.$disconnect();
});

// --- cookie capture helpers (auth.routes.test.ts:197-233 idiom) -------------------------

/** Raw set-cookie header lines from a supertest response. */
function captureCookies(res: request.Response): string[] {
  const raw = res.headers["set-cookie"];
  return Array.isArray(raw) ? raw : raw ? [raw] : [];
}

/** The full `name=value; attributes` line for one cookie, or throws. */
function cookieLine(cookies: string[], name: string): string {
  const line = cookies.find((c) => c.startsWith(`${name}=`));
  if (!line) throw new Error(`cookie ${name} not set`);
  return line;
}

/** Just the `name=value` pair — what you replay via .set("Cookie", ...). */
function cookiePair(line: string): string {
  return line.split(";")[0] ?? "";
}

/** The bare cookie value (after the first =, before the ;). */
function rawValue(line: string): string {
  return line.slice(line.indexOf("=") + 1).split(";")[0] ?? "";
}

/** A complete-profile fixture row (OTP-door provenance: googleId left NULL). */
async function createCompleteUser(email: string): Promise<string> {
  addEmail(email);
  const row = await prisma.user.create({
    data: { email, displayName: "Gauth Fixture", hostel: "BH2", batch: 2026 },
  });
  return row.id;
}

/** Mints a fresh single-use state cookie via /google/start and returns the replay
 * pair plus the nonce the consent URL carried. */
async function mintState(from = "/"): Promise<{ pair: string; nonce: string }> {
  const start = await request(app)
    .get("/api/auth/google/start")
    .query({ from })
    .redirects(0);
  expect(start.status).toBe(302);
  const line = cookieLine(captureCookies(start), OAUTH_STATE_COOKIE);
  const payload = JSON.parse(
    Buffer.from(rawValue(line), "base64url").toString("utf8"),
  ) as { nonce: string; from: string };
  return { pair: cookiePair(line), nonce: payload.nonce };
}

// --- GET /api/auth/google/start (D-03 inert door, D-04 consent URL) ----------------------

describe("GET /api/auth/google/start (16-03 tracer)", () => {
  it("trio absent → 302 /auth?oauth=unavailable with no consent URL and no state cookie (D-03)", async () => {
    envMock.trioOn = false;
    const res = await request(app)
      .get("/api/auth/google/start")
      .query({ from: "/chats/room123" })
      .redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/auth?oauth=unavailable");
    expect(
      captureCookies(res).find((c) => c.startsWith(`${OAUTH_STATE_COOKIE}=`)),
    ).toBeUndefined();
    // Zero upstream calls: the inert check fires before the exchange seam resolves.
    expect(exchangerStub.exchange).not.toHaveBeenCalled();
  });

  it("trio present + from=/chats/room123 → 302 to the Google auth URL carrying state=<64-hex nonce>, select_account, the scope trio, NO offline flag, NO hd; the mp_oauth_state cookie rides the token.service flag discipline and decodes to {nonce, from}", async () => {
    envMock.trioOn = true;
    const res = await request(app)
      .get("/api/auth/google/start")
      .query({ from: "/chats/room123" })
      .redirects(0);
    expect(res.status).toBe(302);
    const location = res.headers.location ?? "";
    expect(location).toMatch(/^https:\/\/accounts\.google\.com\//);
    const url = new URL(location);
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe(envMock.clientId);
    expect(url.searchParams.get("redirect_uri")).toBe(envMock.redirectUri);
    expect(url.searchParams.get("prompt")).toBe("select_account");
    // ONLY the nonce rides the state param — the from payload never leaves the cookie.
    const nonce = url.searchParams.get("state") ?? "";
    expect(nonce).toMatch(/^[0-9a-f]{64}$/);
    expect(url.searchParams.get("scope")?.split(" ")).toEqual([
      "openid",
      "https://www.googleapis.com/auth/userinfo.email",
      "https://www.googleapis.com/auth/userinfo.profile",
    ]);
    // AUTH-10 identity-only: no offline-access flag; D-04: no hosted-domain hint.
    expect(url.searchParams.has("access_type")).toBe(false);
    expect(url.searchParams.has("hd")).toBe(false);

    const stateLine = cookieLine(captureCookies(res), OAUTH_STATE_COOKIE);
    expect(stateLine).toMatch(/HttpOnly/i);
    expect(stateLine).toMatch(/Secure/i);
    expect(stateLine).toMatch(/SameSite=Lax/i);
    expect(stateLine).toMatch(/Path=\/api\/auth/i);
    expect(stateLine).toMatch(/Max-Age=600/i);
    // D-02: the from rides INSIDE the state cookie, bound to the same nonce the URL
    // carries — base64url(JSON {nonce, from}).
    const payload = JSON.parse(
      Buffer.from(rawValue(stateLine), "base64url").toString("utf8"),
    ) as { nonce: string; from: string };
    expect(payload.nonce).toBe(nonce);
    expect(payload.from).toBe("/chats/room123");
  });

  it("unsafe from (https://evil.com) → the cookie payload carries from:/ (fail closed at embed, D-02)", async () => {
    envMock.trioOn = true;
    const res = await request(app)
      .get("/api/auth/google/start")
      .query({ from: "https://evil.com" })
      .redirects(0);
    expect(res.status).toBe(302);
    const stateLine = cookieLine(captureCookies(res), OAUTH_STATE_COOKIE);
    const payload = JSON.parse(
      Buffer.from(rawValue(stateLine), "base64url").toString("utf8"),
    ) as { nonce: string; from: string };
    expect(payload.from).toBe("/");
  });
});

// --- GET /api/auth/google/callback (first-time LINK → issueSession convergence) ----------

describe("GET /api/auth/google/callback (16-03 tracer, first-time LINK)", () => {
  it("valid state + stubbed claims (mixed-case campus email) → links onto the lowercase-stored row (same id, googleId=sub), issueSession's session cookies, 302 to the state-carried from", async () => {
    envMock.trioOn = true;
    const storedEmail = addEmail(`gauth-link-${suffix}@lnmiit.ac.in`);
    const fixtureId = await createCompleteUser(storedEmail);
    const sub = `google-sub-${suffix}-link`;
    // Mixed-case claims of the SAME address: canonicalization must precede every
    // email-keyed statement (Pitfall 8) — the link lands on the lowercase-stored row.
    exchangerStub.exchange.mockResolvedValue({
      sub,
      email: storedEmail.replace(/^[a-z]/, (c) => c.toUpperCase()),
      emailVerified: true,
      displayName: "Google Fixture",
    });

    const start = await request(app)
      .get("/api/auth/google/start")
      .query({ from: "/chats/room123" })
      .redirects(0);
    expect(start.status).toBe(302);
    const stateLine = cookieLine(captureCookies(start), OAUTH_STATE_COOKIE);
    const nonce =
      (
        JSON.parse(
          Buffer.from(rawValue(stateLine), "base64url").toString("utf8"),
        ) as { nonce: string }
      ).nonce ?? "";

    const res = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: nonce })
      .set("Cookie", cookiePair(stateLine))
      .redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/chats/room123");
    // The stubbed exchange consumed the callback's code (and nothing else — the only
    // Google-touching thing in the suite).
    expect(exchangerStub.exchange).toHaveBeenCalledTimes(1);
    expect(exchangerStub.exchange).toHaveBeenCalledWith("stub-auth-code");

    // issueSession verbatim: the OTP door's exact cookie discipline.
    const cookies = captureCookies(res);
    const atLine = cookieLine(cookies, "mp_at");
    expect(atLine).toMatch(/HttpOnly/i);
    expect(atLine).toMatch(/Secure/i);
    expect(atLine).toMatch(/SameSite=Lax/i);
    const rtLine = cookieLine(cookies, "mp_rt");
    expect(rtLine).toMatch(/HttpOnly/i);
    expect(rtLine).toMatch(/Secure/i);
    expect(rtLine).toMatch(/SameSite=Lax/i);
    expect(rtLine).toMatch(/Path=\/api\/auth/i);

    // Single-use: the success pass ALSO clears the state cookie.
    const cleared = cookies.find((c) => c.startsWith(`${OAUTH_STATE_COOKIE}=`));
    expect(cleared).toBeDefined();
    expect(cleared!).toMatch(/Expires=Thu, 01 Jan 1970/i);
    expect(cleared!).toMatch(/Path=\/api\/auth/i);

    // The resolved row is the SAME row; only googleId was written.
    const row = await prisma.user.findUnique({ where: { email: storedEmail } });
    expect(row?.id).toBe(fixtureId);
    expect(row?.googleId).toBe(sub);
    expect(row?.email).toBe(storedEmail);
    expect(row?.displayName).toBe("Gauth Fixture");
    expect(row?.role).toBe("STUDENT");
    // Exactly one refresh family row for the user (issueSession's first family).
    expect(
      await prisma.refreshToken.count({ where: { userId: row!.id } }),
    ).toBe(1);
  });

  it("the minted access cookie authenticates /api/auth/me through sessionResponseSchema (the convergence is real, not shape-magic)", async () => {
    envMock.trioOn = true;
    const storedEmail = addEmail(`gauth-session-${suffix}@lnmiit.ac.in`);
    await createCompleteUser(storedEmail);
    exchangerStub.exchange.mockResolvedValue({
      sub: `google-sub-${suffix}-sess`,
      email: storedEmail,
      emailVerified: true,
      displayName: "Google Fixture",
    });

    const start = await request(app)
      .get("/api/auth/google/start")
      .query({ from: "/" })
      .redirects(0);
    expect(start.status).toBe(302);
    const stateLine = cookieLine(captureCookies(start), OAUTH_STATE_COOKIE);
    const nonce =
      (
        JSON.parse(
          Buffer.from(rawValue(stateLine), "base64url").toString("utf8"),
        ) as { nonce: string }
      ).nonce ?? "";

    const callback = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: nonce })
      .set("Cookie", cookiePair(stateLine))
      .redirects(0);
    expect(callback.status).toBe(302);
    const atLine = cookieLine(captureCookies(callback), "mp_at");

    const me = await request(app)
      .get("/api/auth/me")
      .set("Cookie", cookiePair(atLine))
      .redirects(0);
    expect(me.status).toBe(200);
    const body = sessionResponseSchema.parse(me.body);
    expect(body.user.email).toBe(storedEmail);
    expect(body.profileComplete).toBe(true);
  });
});

// --- Task 2: state/CSRF discipline + Google error-param classification -------------------
// (D-01 landing contract, RFC 9700 single-use state, Pattern 5's A1 mapping. Every
// failure landing must carry the mp_oauth_state clearing header — the unconditional
// clear fired before the branch that threw — and must touch neither the exchange
// seam nor the User table.)

describe("GET /api/auth/google/callback — state discipline + error classification (16-03 Task 2)", () => {
  beforeEach(() => {
    envMock.trioOn = true;
    exchangerStub.exchange.mockReset();
  });

  it("no state cookie → 302 /auth?oauth=state AND the clearing Set-Cookie still fires (clear-unconditionally-first)", async () => {
    const res = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: "a".repeat(64) })
      .redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/auth?oauth=state");
    const cleared = captureCookies(res).find((c) =>
      c.startsWith(`${OAUTH_STATE_COOKIE}=`),
    );
    expect(cleared).toBeDefined();
    expect(cleared!).toMatch(/Expires=Thu, 01 Jan 1970/i);
    expect(cleared!).toMatch(/Path=\/api\/auth/i);
    expect(exchangerStub.exchange).not.toHaveBeenCalled();
    expect(
      captureCookies(res).find((c) => c.startsWith("mp_at=")),
    ).toBeUndefined();
  });

  it("cookie nonce ≠ query state → state landing; a length-different param lands state, never a crypto crash (length guard)", async () => {
    const { pair } = await mintState();
    // Length-different first — timingSafeEqual throws on unequal lengths without the
    // explicit guard, so this exact probe pins the guard's existence.
    const short = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: "abcd" })
      .set("Cookie", pair)
      .redirects(0);
    expect(short.status).toBe(302);
    expect(short.headers.location).toBe("/auth?oauth=state");
    // Same-length mismatch — the timing-safe compare itself rejects.
    const mismatch = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: "b".repeat(64) })
      .set("Cookie", pair)
      .redirects(0);
    expect(mismatch.status).toBe(302);
    expect(mismatch.headers.location).toBe("/auth?oauth=state");
    expect(exchangerStub.exchange).not.toHaveBeenCalled();
  });

  it("replay: re-running the happy-path callback after the first pass lands state (single-use — the state cookie was cleared unconditionally on the first pass)", async () => {
    const { pair, nonce } = await mintState("/chats/room123");
    const replayEmail = addEmail(`gauth-replay-${suffix}@lnmiit.ac.in`);
    await createCompleteUser(replayEmail);
    exchangerStub.exchange.mockResolvedValue({
      sub: `google-sub-${suffix}-replay`,
      email: replayEmail,
      emailVerified: true,
      displayName: "Google Fixture",
    });
    const first = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: nonce })
      .set("Cookie", pair)
      .redirects(0);
    expect(first.status).toBe(302);
    expect(first.headers.location).toBe("/chats/room123");
    // The causality: the first pass's response carried the clearing header — that
    // clear is what dropped the cookie from the browser's jar.
    const clearedOnFirst = captureCookies(first).find((c) =>
      c.startsWith(`${OAUTH_STATE_COOKIE}=`),
    );
    expect(clearedOnFirst).toMatch(/Expires=Thu, 01 Jan 1970/i);

    // Replay leg A: the post-clear jar — no state cookie on the replayed navigation.
    const replayNoCookie = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: nonce })
      .redirects(0);
    expect(replayNoCookie.status).toBe(302);
    expect(replayNoCookie.headers.location).toBe("/auth?oauth=state");
    // Replay leg B: even a stale client that still holds the CLEARED pair (empty
    // value) lands state — the payload carries no nonce to compare.
    const replayClearedPair = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: nonce })
      .set("Cookie", cookiePair(clearedOnFirst!))
      .redirects(0);
    expect(replayClearedPair.status).toBe(302);
    expect(replayClearedPair.headers.location).toBe("/auth?oauth=state");
    // The exchange seam fired exactly once (the first pass) — replays never reach it.
    expect(exchangerStub.exchange).toHaveBeenCalledTimes(1);
  });

  it("valid state + error=access_denied → declined landing; zero exchange calls, zero DB writes, no session cookies (classification precedes exchange)", async () => {
    const claimsEmail = addEmail(`gauth-declined-${suffix}@lnmiit.ac.in`);
    exchangerStub.exchange.mockRejectedValue(
      new Error("exchange must never run on the error-param path"),
    );
    const { pair, nonce } = await mintState();
    const res = await request(app)
      .get("/api/auth/google/callback")
      .query({ error: "access_denied", state: nonce })
      .set("Cookie", pair)
      .redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/auth?oauth=declined");
    expect(exchangerStub.exchange).not.toHaveBeenCalled();
    expect(
      captureCookies(res).find((c) => c.startsWith("mp_at=")),
    ).toBeUndefined();
    expect(await prisma.user.count({ where: { email: claimsEmail } })).toBe(0);
  });

  it("valid state + code + error=access_denied both present → declined BEFORE the exchange (a crafted pair must not reach the seam)", async () => {
    exchangerStub.exchange.mockRejectedValue(
      new Error("exchange must never run on the error-param path"),
    );
    const { pair, nonce } = await mintState();
    const res = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", error: "access_denied", state: nonce })
      .set("Cookie", pair)
      .redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/auth?oauth=declined");
    expect(exchangerStub.exchange).not.toHaveBeenCalled();
  });

  it("valid state + error=admin_policy_enforced → error landing (A1: non-decline Google error params map to error)", async () => {
    exchangerStub.exchange.mockRejectedValue(
      new Error("exchange must never run on the error-param path"),
    );
    const { pair, nonce } = await mintState();
    const res = await request(app)
      .get("/api/auth/google/callback")
      .query({ error: "admin_policy_enforced", state: nonce })
      .set("Cookie", pair)
      .redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/auth?oauth=error");
    expect(exchangerStub.exchange).not.toHaveBeenCalled();
    expect(
      captureCookies(res).find((c) => c.startsWith("mp_at=")),
    ).toBeUndefined();
  });

  it("valid state + rejecting exchanger stub → error landing (unexpected failures land via the route catch-and-land, never JSON)", async () => {
    exchangerStub.exchange.mockRejectedValue(
      new Error("google token endpoint exploded"),
    );
    const { pair, nonce } = await mintState();
    const res = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: nonce })
      .set("Cookie", pair)
      .redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/auth?oauth=error");
    expect(exchangerStub.exchange).toHaveBeenCalledTimes(1);
    expect(exchangerStub.exchange).toHaveBeenCalledWith("stub-auth-code");
    expect(
      captureCookies(res).find((c) => c.startsWith("mp_at=")),
    ).toBeUndefined();
    // The clearing header STILL fired on this landing (clear-unconditionally-first).
    const cleared = captureCookies(res).find((c) =>
      c.startsWith(`${OAUTH_STATE_COOKIE}=`),
    );
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/i);
  });
});

// --- Task 3: claims-gate edge matrix + resolution edge branches ---------------------------
// (AUTH-07 non-enumerability, AUTH-11 ban/admin parity, T-16-08 unverified fail-closed,
// T-16-11 conflicting principal, Pitfall 8 canonicalization. The gate consumes the ONE
// shared matcher and the landing copy rides OAUTH_LANDING_COPY — the 15-02 grep gate
// (campusGateHygiene.test.ts) stays the mechanical no-private-literal proof.)

describe("GET /api/auth/google/callback — claims-gate edges + resolution branches (16-03 Task 3)", () => {
  beforeEach(() => {
    envMock.trioOn = true;
    envMock.allowlist = []; // the admin probes set their own suffix-scoped entry
    exchangerStub.exchange.mockReset();
  });

  it("emailVerified=false claims → campus landing with zero rows created (the literal gate fires BEFORE any lookup/link/create; Pitfall 3's takeover class)", async () => {
    const claimsEmail = addEmail(`gauth-unver1-${suffix}@lnmiit.ac.in`);
    exchangerStub.exchange.mockResolvedValue({
      sub: `google-sub-${suffix}-unver1`,
      email: claimsEmail,
      emailVerified: false,
      displayName: "Google Fixture",
    });
    const { pair, nonce } = await mintState();
    const res = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: nonce })
      .set("Cookie", pair)
      .redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/auth?oauth=campus");
    // The exchange ran (the gate is post-exchange, on SIGNED claims) — but no row was
    // created and no session minted.
    expect(exchangerStub.exchange).toHaveBeenCalledTimes(1);
    expect(await prisma.user.count({ where: { email: claimsEmail } })).toBe(0);
    expect(
      captureCookies(res).find((c) => c.startsWith("mp_at=")),
    ).toBeUndefined();
    expect(
      captureCookies(res).find((c) => c.startsWith(`${OAUTH_STATE_COOKIE}=`)),
    ).toMatch(/Expires=Thu, 01 Jan 1970/i);
  });

  it("emailVerified ABSENT from the payload fixture → campus landing and the registered row is untouched (the literal comparison fails closed on absent — TokenPayload's field is OPTIONAL)", async () => {
    const storedEmail = addEmail(`gauth-unver2-${suffix}@lnmiit.ac.in`);
    const fixtureId = await createCompleteUser(storedEmail);
    const claims = {
      sub: `google-sub-${suffix}-unver2`,
      email: storedEmail,
      displayName: "Google Fixture",
      // emailVerified deliberately ABSENT — cast mirrors the OPTIONAL TokenPayload field
    };
    exchangerStub.exchange.mockResolvedValue(claims as unknown as GoogleClaims);
    const { pair, nonce } = await mintState();
    const res = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: nonce })
      .set("Cookie", pair)
      .redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/auth?oauth=campus");
    const row = await prisma.user.findUnique({ where: { email: storedEmail } });
    expect(row?.id).toBe(fixtureId);
    expect(row?.googleId).toBeNull(); // no link on the unverified claim
    expect(row?.displayName).toBe("Gauth Fixture"); // no profile write either
    expect(
      captureCookies(res).find((c) => c.startsWith("mp_at=")),
    ).toBeUndefined();
  });

  it("non-campus email → campus landing byte-identical whether or not the address is registered (two fixtures, FULL Location string equality — non-enumerability pre-lookup, AUTH-07)", async () => {
    const registeredEmail = addEmail(`gauth-nc-reg-${suffix}@gmail.com`);
    await createCompleteUser(registeredEmail);
    exchangerStub.exchange.mockResolvedValue({
      sub: `google-sub-${suffix}-nc-reg`,
      email: registeredEmail,
      emailVerified: true,
      displayName: "Google Fixture",
    });
    const regState = await mintState();
    const reg = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: regState.nonce })
      .set("Cookie", regState.pair)
      .redirects(0);
    expect(reg.status).toBe(302);

    // Unregistered leg: no fixture row exists for this address.
    const unregEmail = `gauth-nc-unreg-${suffix}@gmail.com`;
    exchangerStub.exchange.mockReset();
    exchangerStub.exchange.mockResolvedValue({
      sub: `google-sub-${suffix}-nc-unreg`,
      email: unregEmail,
      emailVerified: true,
      displayName: "Google Fixture",
    });
    const unregState = await mintState();
    const unreg = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: unregState.nonce })
      .set("Cookie", unregState.pair)
      .redirects(0);
    expect(unreg.status).toBe(302);

    // The byte-identity idiom (auth.routes.test.ts:168-189): FULL Location equality.
    expect(reg.headers.location).toBe("/auth?oauth=campus");
    expect(unreg.headers.location).toBe(reg.headers.location);
    // Neither leg created a row for the non-campus address.
    expect(await prisma.user.count({ where: { email: unregEmail } })).toBe(0);
  });

  it("fully UPPERCASE claims email links onto the lowercase-stored row — canonicalization precedes EVERY email-keyed statement (gate, link lookup, ban read; Pitfall 8)", async () => {
    const storedEmail = addEmail(`gauth-mixed-${suffix}@lnmiit.ac.in`);
    const fixtureId = await createCompleteUser(storedEmail);
    const sub = `google-sub-${suffix}-mixed`;
    exchangerStub.exchange.mockResolvedValue({
      sub,
      email: storedEmail.toUpperCase(),
      emailVerified: true,
      displayName: "Google Fixture",
    });
    const { pair, nonce } = await mintState("/chats/deep-link");
    const res = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: nonce })
      .set("Cookie", pair)
      .redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/chats/deep-link");
    const row = await prisma.user.findUnique({ where: { email: storedEmail } });
    expect(row?.id).toBe(fixtureId); // the SAME row
    expect(row?.googleId).toBe(sub);
    expect(row?.email).toBe(storedEmail); // storage casing untouched
    expect(row?.displayName).toBe("Gauth Fixture"); // the link writes ONLY googleId
  });

  it("banned fixture row → suspended landing; googleId NOT written (the ban gate precedes the link write), no fresh clean row minted, no session cookies (AUTH-11 / T-16-10)", async () => {
    const storedEmail = addEmail(`gauth-banned-${suffix}@lnmiit.ac.in`);
    await createCompleteUser(storedEmail);
    await prisma.user.update({
      where: { email: storedEmail },
      data: { bannedAt: new Date() },
    });
    exchangerStub.exchange.mockResolvedValue({
      sub: `google-sub-${suffix}-banned`,
      email: storedEmail,
      emailVerified: true,
      displayName: "Google Fixture",
    });
    const { pair, nonce } = await mintState();
    const res = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: nonce })
      .set("Cookie", pair)
      .redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/auth?oauth=suspended");
    expect(
      captureCookies(res).find((c) => c.startsWith("mp_at=")),
    ).toBeUndefined();
    // Row-state invariants AFTER the callback: exactly one row (no fresh clean row),
    // still banned, still googleId-null (the ban gate ran BEFORE any link write).
    const rows = await prisma.user.findMany({ where: { email: storedEmail } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.bannedAt).not.toBeNull();
    expect(rows[0]?.googleId).toBeNull();
  });

  it("resolved row already linked to a DIFFERENT sub → error landing; the stored googleId survives (conflicting principal = attack signal, never overwritten; T-16-11)", async () => {
    const storedEmail = addEmail(`gauth-conflict-${suffix}@lnmiit.ac.in`);
    await createCompleteUser(storedEmail);
    const ownerSub = `google-sub-${suffix}-owner`;
    await prisma.user.update({
      where: { email: storedEmail },
      data: { googleId: ownerSub },
    });
    exchangerStub.exchange.mockResolvedValue({
      sub: `google-sub-${suffix}-attacker`,
      email: storedEmail,
      emailVerified: true,
      displayName: "Google Fixture",
    });
    const { pair, nonce } = await mintState();
    const res = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: nonce })
      .set("Cookie", pair)
      .redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/auth?oauth=error");
    const row = await prisma.user.findUnique({ where: { email: storedEmail } });
    expect(row?.googleId).toBe(ownerSub); // NOT overwritten by the incoming sub
    expect(
      captureCookies(res).find((c) => c.startsWith("mp_at=")),
    ).toBeUndefined();
  });

  it("allowlisted email CREATING via Google → created row role ADMIN (create-path stamp, exactly the OTP door's create-branch shape; AUTH-11)", async () => {
    const claimsEmail = addEmail(`gauth-admin-${suffix}@lnmiit.ac.in`);
    envMock.allowlist = [claimsEmail]; // suffix-scoped entry; beforeEach resets it
    const sub = `google-sub-${suffix}-admin`;
    exchangerStub.exchange.mockResolvedValue({
      sub,
      email: claimsEmail,
      emailVerified: true,
      displayName: "Google Fixture",
    });
    const { pair, nonce } = await mintState();
    const res = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: nonce })
      .set("Cookie", pair)
      .redirects(0);
    expect(res.status).toBe(302);
    const row = await prisma.user.findUnique({ where: { email: claimsEmail } });
    expect(row?.googleId).toBe(sub);
    expect(row?.role).toBe("ADMIN"); // ← the create-path stamp (Pitfall 5)
  });

  it("allowlisted email LINKING via Google → role untouched (the link write stays googleId-only; the boot-sync self-heal re-promotes at restart, Pitfall 5)", async () => {
    const storedEmail = addEmail(`gauth-adminlink-${suffix}@lnmiit.ac.in`);
    const fixtureId = await createCompleteUser(storedEmail); // role STUDENT default
    envMock.allowlist = [storedEmail];
    const sub = `google-sub-${suffix}-adminlink`;
    exchangerStub.exchange.mockResolvedValue({
      sub,
      email: storedEmail,
      emailVerified: true,
      displayName: "Google Fixture",
    });
    const { pair, nonce } = await mintState();
    const res = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: nonce })
      .set("Cookie", pair)
      .redirects(0);
    expect(res.status).toBe(302);
    const row = await prisma.user.findUnique({ where: { email: storedEmail } });
    expect(row?.id).toBe(fixtureId); // the SAME row — it was a link, not a create
    expect(row?.googleId).toBe(sub); // the link succeeded
    expect(row?.role).toBe("STUDENT"); // the link path NEVER touches role
  });

  it("the landing copy is imported, never re-typed: OauthLandingError('suspended').message IS BANNED_OTP_COPY and ('campus') IS CAMPUS_GATE_COPY via the shared map (D-05)", () => {
    expect(new OauthLandingError("suspended").message).toBe(BANNED_OTP_COPY);
    expect(new OauthLandingError("campus").message).toBe(CAMPUS_GATE_COPY);
  });
});

// --- Consume-side from re-validation (T-16-07 fail-closed leg) ----------------------------
// The embed leg (unsafe from → "/" at /google/start, probed above) and the
// safe-consume leg (302 to the state-carried from, tracer probe) are pinned — but a
// CRAFTED state cookie can arrive at the callback carrying ANY from payload (embed
// validation is never trusted twice, D-02): a cookie whose from holds the Pitfall-2
// backslash bypass vector and whose nonce MATCHES the state param must still complete
// the sign-in but land "/" — the consume leg re-validates through the shared hardened
// validator, fails closed to null, and the route emits returnTo ?? "/" (never the
// crafted off-origin Location).
describe("GET /api/auth/google/callback — consume-side from re-validation (T-16-07)", () => {
  it("a crafted state cookie whose from carries the backslash bypass vector (matching nonce) → the callback still succeeds (session issued) but 302s to / — the consume leg re-validates and fails closed, never re-emitting the crafted Location", async () => {
    envMock.trioOn = true;
    const sub = `google-sub-${suffix}-consume`;
    const storedEmail = addEmail(`gauth-consume-${suffix}@lnmiit.ac.in`);
    // A row already carrying OUR sub → the callback resolves via the bySub branch
    // (no link write, no enqueue) — the probe isolates the returnTo leg.
    await prisma.user.create({
      data: {
        email: storedEmail,
        displayName: "Gauth Fixture",
        hostel: "BH2",
        batch: 2026,
        googleId: sub,
      },
    });
    exchangerStub.exchange.mockResolvedValue({
      sub,
      email: storedEmail,
      emailVerified: true,
      displayName: "Google Fixture",
    });

    // The crafted cookie: valid 64-hex nonce, UNSAFE from ("/\evil.com" — the
    // Pitfall-2 bypass vector WHATWG normalizes to a slash in a server 302).
    const nonce = randomBytes(32).toString("hex");
    const crafted = Buffer.from(
      JSON.stringify({ nonce, from: "/\\evil.com" }),
    ).toString("base64url");

    const res = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: nonce })
      .set("Cookie", `${OAUTH_STATE_COOKIE}=${crafted}`)
      .redirects(0);

    // The callback SUCCEEDED (state matched, gate passed, row resolved): the session
    // is issued — proving this is the success branch's fail-closed returnTo, not an
    // error landing.
    expect(res.status).toBe(302);
    expect(exchangerStub.exchange).toHaveBeenCalledWith("stub-auth-code");
    expect(cookieLine(captureCookies(res), "mp_at")).toMatch(/HttpOnly/i);

    // The consume-side re-validation failed the crafted from closed → the route lands
    // "/" — NEVER the crafted off-origin Location.
    expect(res.headers.location).toBe("/");

    // The unconditional clear still fired on this success pass (single-use).
    const cleared = captureCookies(res).find((c) =>
      c.startsWith(`${OAUTH_STATE_COOKIE}=`),
    );
    expect(cleared).toBeDefined();
    expect(cleared!).toMatch(/Expires=Thu, 01 Jan 1970/i);
    expect(cleared!).toMatch(/Path=\/api\/auth/i);

    // The bySub resolution wrote nothing (googleId already ours, role untouched).
    const row = await prisma.user.findUnique({ where: { email: storedEmail } });
    expect(row?.googleId).toBe(sub);
    expect(row?.role).toBe("STUDENT");
  });

  // 17-02 (AUTH-13, Pitfall 5): the needs-profile EMIT leg. The callback's
  // incomplete-profile landing is the ONLY carrier across the full-page-load
  // boundary — the route must emit the state-carried return path as a
  // VALIDATED, encoded ?from= on /auth/profile (the route re-validates at
  // emit; the service's re-consume already nulled unsafe values — the
  // deliberate double-guard per T-16-07). No returnTo → the bare landing,
  // byte-identical with the pre-17-02 behavior.
  it("needs-profile + a validated state-carried from → 302 Location exactly /auth/profile?from=%2Fchats%2Froom-1 — the emit leg carries the return path across the full-page-load boundary (17-02, the named criterion-4 gap)", async () => {
    envMock.trioOn = true;
    const sub = `google-sub-${suffix}-emit`;
    const storedEmail = addEmail(`gauth-emit-${suffix}@lnmiit.ac.in`);
    // A bySub-resolved row that is still needs-profile (the Google create
    // shape: displayName rides the claims, hostel + batch stay null — D-02);
    // profileComplete false is what routes the callback to the /auth/profile
    // landing leg.
    await prisma.user.create({
      data: {
        email: storedEmail,
        displayName: "Google Fixture",
        googleId: sub,
      },
    });
    exchangerStub.exchange.mockResolvedValue({
      sub,
      email: storedEmail,
      emailVerified: true,
      displayName: "Google Fixture",
    });
    const { pair, nonce } = await mintState("/chats/room-1");
    const res = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: nonce })
      .set("Cookie", pair)
      .redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/auth/profile?from=%2Fchats%2Froom-1");
    // The session is issued on this leg regardless of the landing target
    // (verify-otp's convergence twin).
    expect(cookieLine(captureCookies(res), "mp_at")).toMatch(/HttpOnly/i);
    // The unconditional state-cookie clear still fired (single-use).
    const cleared = captureCookies(res).find((c) =>
      c.startsWith(`${OAUTH_STATE_COOKIE}=`),
    );
    expect(cleared).toBeDefined();
    expect(cleared!).toMatch(/Expires=Thu, 01 Jan 1970/i);
  });

  it("needs-profile + a state cookie carrying NO from → 302 Location exactly /auth/profile (bare — byte-identical with the pre-17-02 emit)", async () => {
    envMock.trioOn = true;
    const sub = `google-sub-${suffix}-emitbare`;
    const storedEmail = addEmail(`gauth-emitbare-${suffix}@lnmiit.ac.in`);
    await prisma.user.create({
      data: {
        email: storedEmail,
        displayName: "Google Fixture",
        googleId: sub,
      },
    });
    exchangerStub.exchange.mockResolvedValue({
      sub,
      email: storedEmail,
      emailVerified: true,
      displayName: "Google Fixture",
    });
    // A crafted cookie whose payload has NO from key at all (payload.from is
    // undefined → the consume-side re-validation fails closed → returnTo
    // null → the bare landing).
    const nonce = randomBytes(32).toString("hex");
    const crafted = Buffer.from(JSON.stringify({ nonce })).toString(
      "base64url",
    );
    const res = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: nonce })
      .set("Cookie", `${OAUTH_STATE_COOKIE}=${crafted}`)
      .redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/auth/profile");
    expect(cookieLine(captureCookies(res), "mp_at")).toMatch(/HttpOnly/i);
  });

  it("needs-profile + a crafted state cookie whose from carries the backslash bypass → 302 Location exactly /auth/profile (bare — fail closed at emit; the route re-validates and never emits the encoded bypass, T-17-06)", async () => {
    envMock.trioOn = true;
    const sub = `google-sub-${suffix}-emitbypass`;
    const storedEmail = addEmail(`gauth-emitbypass-${suffix}@lnmiit.ac.in`);
    await prisma.user.create({
      data: {
        email: storedEmail,
        displayName: "Google Fixture",
        googleId: sub,
      },
    });
    exchangerStub.exchange.mockResolvedValue({
      sub,
      email: storedEmail,
      emailVerified: true,
      displayName: "Google Fixture",
    });
    // The crafted cookie: valid 64-hex nonce, UNSAFE from ("/\evil.com" —
    // the Pitfall-2 bypass vector). The service's re-consume nulls it AND the
    // route re-validates at emit — the deliberate double-guard (T-16-07).
    const nonce = randomBytes(32).toString("hex");
    const crafted = Buffer.from(
      JSON.stringify({ nonce, from: "/\\evil.com" }),
    ).toString("base64url");
    const res = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "stub-auth-code", state: nonce })
      .set("Cookie", `${OAUTH_STATE_COOKIE}=${crafted}`)
      .redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/auth/profile");
    expect(cookieLine(captureCookies(res), "mp_at")).toMatch(/HttpOnly/i);
  });
});
