import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  campusOtpMailCopy,
  errorResponseSchema,
  requestOtpResponseSchema,
  sessionResponseSchema,
} from "@lnm/shared";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import type { OtpJob } from "../../workers/mail.types";
import { mailQueue } from "../../workers/queues";
import { sha256 } from "../../services/otp.service";

// Same isolation rule as otp.service.test.ts: the real shared "mail" queue is owned by
// the worker integration suite — stub the producer seam here.
vi.mock("../../workers/queues", () => ({
  mailQueue: { add: vi.fn().mockResolvedValue(undefined) },
}));

// Route tests all arrive from one loopback IP, so the real per-IP send windows
// (30/hour) exhaust across repeated runs within the hour. The real Upstash windows
// are exercised with unique per-call fake IPs in otp.service.test.ts; here the
// limiter seam is stubbed so route-level wire shapes stay deterministic.
vi.mock("../../api/middleware/rateLimit", () => ({
  limitOtpSend: vi.fn().mockResolvedValue(undefined),
  limitOtpVerify: vi.fn().mockResolvedValue(undefined),
}));

// Route-level AUTH-01 tests over real HTTP (supertest, echo.routes.test.ts harness
// shape). Hits the real service stack: Neon (OtpCode rows), the 02-02 mail queue, and
// the real Upstash REST rate-limit windows with collision-proof unique per-test emails
// so runs never exhaust each other's windows.
const app = createApp();

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const campusEmail = `route-test-${suffix}@lnmiit.ac.in`;
const otherCampusEmail = `route-test-other-${suffix}@lnmiit.ac.in`;
const usedEmails = [campusEmail, otherCampusEmail];
const addEmail = (email: string) => {
  if (!usedEmails.includes(email)) usedEmails.push(email);
  return email;
};

/** The plaintext code the service handed to the (stubbed) producer for this email. */
function lastOtpCodeFor(email: string): string {
  const call = vi
    .mocked(mailQueue.add)
    .mock.calls.reverse()
    .find(
      (call): call is [string, OtpJob] =>
        call[1].to === email && call[1].kind === "otp",
    );
  if (!call) throw new Error(`no enqueued OTP for ${email}`);
  return call[1].code;
}

// Success-copy assertions consume the shared D-04 constant (campusOtpMailCopy,
// imported from the barrel — never a re-typed template). The email is the caller's
// own input, so the copy reveals nothing about registration status; a re-typed
// string here would let route-level and service-level copy drift apart.

afterAll(async () => {
  // Child-first cleanup: OtpCode/RefreshToken rows reference Users.
  await prisma.otpCode.deleteMany({ where: { email: { in: usedEmails } } });
  await prisma.refreshToken.deleteMany({
    where: { user: { email: { in: usedEmails } } },
  });
  await prisma.user.deleteMany({ where: { email: { in: usedEmails } } });
  await prisma.$disconnect();
});

describe("POST /api/auth/request-otp", () => {
  it("returns 422 VALIDATION_ERROR for a non-campus email (schema refine at the edge)", async () => {
    const res = await request(app)
      .post("/api/auth/request-otp")
      .send({ email: "student@gmail.com" });
    expect(res.status).toBe(422);
    const body = errorResponseSchema.parse(res.body);
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });

  it("returns 200 with the exact non-enumerable copy for a campus email", async () => {
    const res = await request(app)
      .post("/api/auth/request-otp")
      .send({ email: campusEmail });
    expect(res.status).toBe(200);
    const body = requestOtpResponseSchema.parse(res.body);
    expect(body.message).toBe(campusOtpMailCopy(campusEmail));
  });

  it("is byte-identical (modulo the caller's own email) across two different addresses", async () => {
    const res = await request(app)
      .post("/api/auth/request-otp")
      .send({ email: otherCampusEmail });
    expect(res.status).toBe(200);
    const body = requestOtpResponseSchema.parse(res.body);
    // Normalizing out the caller-supplied email must leave byte-identical copy —
    // no response may branch on registration status (plan prohibition).
    expect(body.message).toBe(campusOtpMailCopy(otherCampusEmail));
    expect(body.message.replaceAll(otherCampusEmail, "<email>")).toBe(
      campusOtpMailCopy(campusEmail).replaceAll(campusEmail, "<email>"),
    );
  });
});

describe("POST /api/auth/verify-otp", () => {
  it("returns 200 with the shared session shape and consumes the code on the correct OTP (Test 1)", async () => {
    const email = addEmail(`route-verify-ok-${suffix}@lnmiit.ac.in`);
    await request(app).post("/api/auth/request-otp").send({ email });
    const code = lastOtpCodeFor(email);
    const res = await request(app)
      .post("/api/auth/verify-otp")
      .send({ email, code });
    expect(res.status).toBe(200);
    const body = sessionResponseSchema.parse(res.body);
    expect(body.user.email).toBe(email);
    expect(body.profileComplete).toBe(false);
    const row = await prisma.otpCode.findFirst({
      where: { email },
      orderBy: { createdAt: "desc" },
    });
    expect(row?.consumedAt).not.toBeNull();
  });

  it("wrong, expired, and never-requested all return the field-for-field identical 401 body (Test 4)", async () => {
    // wrong code (a real, unconsumed row exists)
    const wrongEmail = addEmail(`route-verify-wrong-${suffix}@lnmiit.ac.in`);
    await request(app)
      .post("/api/auth/request-otp")
      .send({ email: wrongEmail });
    const wrongRes = await request(app)
      .post("/api/auth/verify-otp")
      .send({ email: wrongEmail, code: "000000" });
    // expired code (seeded directly, already past TTL)
    const expiredEmail = addEmail(
      `route-verify-expired-${suffix}@lnmiit.ac.in`,
    );
    const { createHash } = await import("node:crypto");
    await prisma.otpCode.create({
      data: {
        email: expiredEmail,
        codeHash: createHash("sha256").update("222222").digest("hex"),
        expiresAt: new Date(Date.now() - 1000),
      },
    });
    const expiredRes = await request(app)
      .post("/api/auth/verify-otp")
      .send({ email: expiredEmail, code: "222222" });
    // never-requested address
    const neverEmail = addEmail(`route-verify-never-${suffix}@lnmiit.ac.in`);
    const neverRes = await request(app)
      .post("/api/auth/verify-otp")
      .send({ email: neverEmail, code: "333333" });

    for (const res of [wrongRes, expiredRes, neverRes]) {
      expect(res.status).toBe(401);
    }
    // Field-for-field identical through the shared error contract.
    const bodies = [wrongRes, expiredRes, neverRes].map((r) =>
      errorResponseSchema.parse(r.body),
    );
    expect(bodies[0]).toEqual(bodies[1]);
    expect(bodies[1]).toEqual(bodies[2]);
    expect(bodies[0].error.code).toBe("INVALID_OTP");
  });

  it("request-otp success copy is byte-identical for an address with a User row vs one that never will (Test 5)", async () => {
    const withUser = addEmail(`route-enum-with-user-${suffix}@lnmiit.ac.in`);
    const withoutUser = addEmail(`route-enum-no-user-${suffix}@lnmiit.ac.in`);
    await prisma.user.create({ data: { email: withUser } }); // registered directly
    const resA = await request(app)
      .post("/api/auth/request-otp")
      .send({ email: withUser });
    const resB = await request(app)
      .post("/api/auth/request-otp")
      .send({ email: withoutUser });
    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    // The copy interpolates the caller-supplied email (UI-SPEC), so byte-identity is
    // asserted with each body's own email normalized out — what must not vary is
    // anything the SERVER knows about registration status.
    const norm = (text: string, email: string) =>
      text.replaceAll(email, "<email>");
    expect(norm(resA.text, withUser)).toBe(norm(resB.text, withoutUser));
    expect(norm(resA.text, withUser)).toBe(
      norm(JSON.stringify({ message: campusOtpMailCopy(withUser) }), withUser),
    );
  });
});

// --- Session rotation (02-04, AUTH-02) --------------------------------------------------
// The rotation behavior block runs over real HTTP with the real Neon RefreshToken rows:
// cookie capture from res.headers["set-cookie"], replay via .set("Cookie", ...), and
// Promise.all for the parallel-race test (02-PATTERNS supertest conventions).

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

/** The bare cookie value — what the DB hash is computed over. */
function rawValue(line: string): string {
  return line.slice(line.indexOf("=") + 1).split(";")[0] ?? "";
}

/** Full signup over HTTP: request-otp + verify-otp; returns both cookie LINES. */
async function signup(email: string): Promise<{ at: string; rt: string }> {
  await request(app).post("/api/auth/request-otp").send({ email });
  const res = await request(app)
    .post("/api/auth/verify-otp")
    .send({ email, code: lastOtpCodeFor(email) });
  if (res.status !== 200)
    throw new Error(`signup failed for ${email}: ${res.status}`);
  const cookies = captureCookies(res);
  return {
    at: cookieLine(cookies, "mp_at"),
    rt: cookieLine(cookies, "mp_rt"),
  };
}

describe("sessions (02-04): verify-otp issues cookies, refresh rotates", () => {
  it("Test 1: verify-otp sets mp_at (15 min) and mp_rt (30 days, Path=/api/auth), both httpOnly/Secure/SameSite=Lax", async () => {
    const email = addEmail(`route-sess-issue-${suffix}@lnmiit.ac.in`);
    const { at, rt } = await signup(email);
    for (const line of [at, rt]) {
      expect(line).toMatch(/HttpOnly/i);
      expect(line).toMatch(/Secure/i);
      expect(line).toMatch(/SameSite=Lax/i);
    }
    expect(at).toMatch(/Max-Age=900/i);
    expect(rt).toMatch(/Max-Age=2592000/i);
    expect(rt).toMatch(/Path=\/api\/auth/i);
  });

  it("Test 2: POST /auth/refresh with mp_rt returns 200, a NEW mp_rt, and a ~30-day-out successor row", async () => {
    const email = addEmail(`route-sess-rotate-${suffix}@lnmiit.ac.in`);
    const { rt } = await signup(email);
    const res = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", cookiePair(rt));
    expect(res.status).toBe(200);
    sessionResponseSchema.parse(res.body);
    const newRt = captureCookies(res).find((c) => c.startsWith("mp_rt="))!;
    expect(rawValue(newRt)).not.toBe(rawValue(rt));
    const row = await prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(rawValue(newRt)) },
    });
    expect(row).not.toBeNull();
    const days = (row!.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9); // sliding: measured from NOW, not first login
    expect(days).toBeLessThan(30.1);
  });

  it("Test 3: replaying the OLD mp_rt within the grace window returns 401 SESSION_REFRESH_RACE and the family survives", async () => {
    const email = addEmail(`route-sess-race-${suffix}@lnmiit.ac.in`);
    const { rt } = await signup(email);
    const first = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", cookiePair(rt));
    expect(first.status).toBe(200);
    const newRt = captureCookies(first).find((c) => c.startsWith("mp_rt="))!;
    const replay = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", cookiePair(rt));
    expect(replay.status).toBe(401);
    expect(errorResponseSchema.parse(replay.body).error.code).toBe(
      "SESSION_REFRESH_RACE",
    );
    // The two-tab race is normal — the winner's cookie must still refresh.
    const again = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", cookiePair(newRt));
    expect(again.status).toBe(200);
  });

  it("Test 4: replay beyond the grace window revokes the entire family and returns 401 SESSION_INVALID", async () => {
    const email = addEmail(`route-sess-theft-${suffix}@lnmiit.ac.in`);
    const { rt } = await signup(email);
    const first = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", cookiePair(rt));
    const newRt = captureCookies(first).find((c) => c.startsWith("mp_rt="))!;
    // Backdate the consumed row past the 45s grace window (test-only write, per plan).
    await prisma.refreshToken.update({
      where: { tokenHash: sha256(rawValue(rt)) },
      data: { consumedAt: new Date(Date.now() - 60_000) },
    });
    const replay = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", cookiePair(rt));
    expect(replay.status).toBe(401);
    expect(errorResponseSchema.parse(replay.body).error.code).toBe(
      "SESSION_INVALID",
    );
    const familyId = (await prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(rawValue(rt)) },
    }))!.familyId;
    expect(
      await prisma.refreshToken.count({
        where: { familyId, consumedAt: null },
      }),
    ).toBe(0);
    // Subsequent refreshes with any family member fail.
    const member = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", cookiePair(newRt));
    expect(member.status).toBe(401);
  });

  it("Test 5: 8 parallel refreshes sharing one cookie yield exactly one 200, zero family revocations, and the winner still refreshes", async () => {
    const email = addEmail(`route-sess-par-${suffix}@lnmiit.ac.in`);
    const { rt } = await signup(email);
    const initial = await prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(rawValue(rt)) },
    });
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        request(app).post("/api/auth/refresh").set("Cookie", cookiePair(rt)),
      ),
    );
    const ok = results.filter((r) => r.status === 200);
    expect(ok).toHaveLength(1);
    for (const r of results.filter((x) => x.status !== 200)) {
      expect(errorResponseSchema.parse(r.body).error.code).toBe(
        "SESSION_REFRESH_RACE",
      );
    }
    // Zero revocations: exactly one unconsumed successor in the family.
    expect(
      await prisma.refreshToken.count({
        where: { familyId: initial!.familyId, consumedAt: null },
      }),
    ).toBe(1);
    const winnerCookie = cookiePair(
      captureCookies(ok[0]).find((c) => c.startsWith("mp_rt="))!,
    );
    const later = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", winnerCookie);
    expect(later.status).toBe(200);
  });

  it("Test 6: refresh with no mp_rt cookie returns 401 SESSION_INVALID", async () => {
    const res = await request(app).post("/api/auth/refresh");
    expect(res.status).toBe(401);
    expect(errorResponseSchema.parse(res.body).error.code).toBe(
      "SESSION_INVALID",
    );
  });
});

// --- requireAuth + logout (02-04 Task 2, AUTH-03) ---------------------------------------

describe("GET /api/auth/me", () => {
  it("returns 200 with the shared session shape for a valid access cookie", async () => {
    const email = addEmail(`route-me-ok-${suffix}@lnmiit.ac.in`);
    const { at } = await signup(email);
    const res = await request(app).get("/api/auth/me").set("Cookie", at);
    expect(res.status).toBe(200);
    const body = sessionResponseSchema.parse(res.body);
    expect(body.user.email).toBe(email);
    expect(body.profileComplete).toBe(false);
  });

  it("returns 401 UNAUTHORIZED without a cookie", async () => {
    const res = await request(app).get("/api/auth/me");
    expect(res.status).toBe(401);
    expect(errorResponseSchema.parse(res.body).error.code).toBe("UNAUTHORIZED");
  });

  it("returns 401 once tokenVersion was bumped server-side (logout-all kills access tokens within their lifetime)", async () => {
    const email = addEmail(`route-me-bump-${suffix}@lnmiit.ac.in`);
    const { at } = await signup(email);
    await request(app).post("/api/auth/logout-all").set("Cookie", at);
    const res = await request(app).get("/api/auth/me").set("Cookie", at);
    expect(res.status).toBe(401);
    expect(errorResponseSchema.parse(res.body).error.code).toBe("UNAUTHORIZED");
  });
});

describe("POST /api/auth/logout", () => {
  it("clears both cookies and revokes only the presented token's family (D-03)", async () => {
    const email = addEmail(`route-logout-${suffix}@lnmiit.ac.in`);
    const { at, rt } = await signup(email);
    const res = await request(app)
      .post("/api/auth/logout")
      .set("Cookie", `${at}; ${cookiePair(rt)}`);
    expect(res.status).toBe(200);
    // Cookies cleared: the clear headers carry the epoch expiry and the refresh path.
    const clears = captureCookies(res);
    expect(clears.find((c) => c.startsWith("mp_at="))).toMatch(
      /Expires=Thu, 01 Jan 1970/i,
    );
    expect(clears.find((c) => c.startsWith("mp_rt="))).toMatch(
      /Expires=Thu, 01 Jan 1970/i,
    );
    expect(clears.find((c) => c.startsWith("mp_rt="))).toMatch(
      /Path=\/api\/auth/i,
    );
    // Family revoked server-side: no unconsumed rows remain.
    const hash = sha256(rawValue(rt));
    const familyId = (await prisma.refreshToken.findUnique({
      where: { tokenHash: hash },
    }))!.familyId;
    expect(
      await prisma.refreshToken.count({
        where: { familyId, consumedAt: null },
      }),
    ).toBe(0);
  });

  it("old mp_rt replay after backdating beyond the grace window fails SESSION_INVALID", async () => {
    const email = addEmail(`route-logout-replay-${suffix}@lnmiit.ac.in`);
    const { at, rt } = await signup(email);
    await request(app)
      .post("/api/auth/logout")
      .set("Cookie", `${at}; ${cookiePair(rt)}`);
    await prisma.refreshToken.update({
      where: { tokenHash: sha256(rawValue(rt)) },
      data: { consumedAt: new Date(Date.now() - 60_000) },
    });
    const replay = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", cookiePair(rt));
    expect(replay.status).toBe(401);
    expect(errorResponseSchema.parse(replay.body).error.code).toBe(
      "SESSION_INVALID",
    );
  });

  it("is idempotent — 200 even when no refresh cookie is present", async () => {
    const email = addEmail(`route-logout-idem-${suffix}@lnmiit.ac.in`);
    const { at } = await signup(email);
    const res = await request(app).post("/api/auth/logout").set("Cookie", at);
    expect(res.status).toBe(200);
  });
});

describe("two-device scenarios (D-03: logout-current spares, logout-all kills)", () => {
  /** Second verify-otp for the SAME email — a second device family. The 60s resend
   * cooldown makes a second request-otp impossible here, so seed the code directly. */
  async function secondDeviceLogin(
    email: string,
  ): Promise<{ at: string; rt: string }> {
    await prisma.otpCode.create({
      data: {
        email,
        codeHash: sha256("543210"),
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    });
    const res = await request(app)
      .post("/api/auth/verify-otp")
      .send({ email, code: "543210" });
    if (res.status !== 200)
      throw new Error(`second login failed: ${res.status}`);
    const cookies = captureCookies(res);
    return {
      at: cookieLine(cookies, "mp_at"),
      rt: cookieLine(cookies, "mp_rt"),
    };
  }

  it("logout on device A leaves device B's refresh working", async () => {
    const email = addEmail(`route-two-dev-${suffix}@lnmiit.ac.in`);
    const deviceA = await signup(email);
    const deviceB = await secondDeviceLogin(email);
    await request(app)
      .post("/api/auth/logout")
      .set("Cookie", `${deviceA.at}; ${cookiePair(deviceA.rt)}`);
    const bRefresh = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", cookiePair(deviceB.rt));
    expect(bRefresh.status).toBe(200);
  });

  it("logout-all on A kills device B: refresh 401 AND /me 401; a pre-bump refresh token cannot rotate (Pitfall 7)", async () => {
    const email = addEmail(`route-two-all-${suffix}@lnmiit.ac.in`);
    const deviceA = await signup(email);
    const deviceB = await secondDeviceLogin(email);
    await request(app).post("/api/auth/logout-all").set("Cookie", deviceA.at);
    // B's refresh dies immediately (rows deleted).
    const bRefresh = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", cookiePair(deviceB.rt));
    expect(bRefresh.status).toBe(401);
    // B's access token dies at its next requireAuth (ver mismatch).
    const bMe = await request(app)
      .get("/api/auth/me")
      .set("Cookie", deviceB.at);
    expect(bMe.status).toBe(401);
    expect(errorResponseSchema.parse(bMe.body).error.code).toBe("UNAUTHORIZED");
  });
});
