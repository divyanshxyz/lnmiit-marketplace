import { readFileSync } from "node:fs";
import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../app";
import { prisma } from "../lib/prisma";
import type { GoogleClaims } from "./google.exchanger";
import { OAUTH_STATE_COOKIE } from "./google.auth.service";
import type { GoogleLinkedJob } from "../workers/mail.types";
import { mailQueue } from "../workers/queues";

// The linking persistence proof suite (16-04, AUTH-08/11, roadmap criterion 2) — the
// executable proof that the Google door links at the ROW level over the REAL Neon dev
// branch, driven through the REAL route chain (supertest start -> capture
// mp_oauth_state -> callback) with the exchange stubbed at the exchanger module seam
// (structurally zero requests to accounts.google.com, Pitfall 7). Idioms copied from
// auth.routes.test.ts (supertest against createApp, vi.mock seams, suffix-scoped
// fixture emails, cookie-capture helpers) and moderation.db.test.ts (the *.db.test.ts
// real-Neon discipline: unique suffix per run, GUARDED child-first afterAll per
// 01-REVIEW CRITICAL CR-01, exact-count assertions).
//
// What is proven here that the 16-03 route suite does not: the row delta is EXACTLY
// googleId (field-level byte-equality incl. role/displayName/hostel/batch), the
// listings/favorites/chat-membership fixtures survive the link untouched, two
// CONCURRENT first sign-ins converge on one row with exactly one notification, and
// every fail-closed branch (unverified, banned, conflicting principal) is proven at
// the persisted-row level — the plan's T-16-12/T-16-13 mitigations.

// Same isolation rule as every db suite: the real shared "mail" queue is owned by the
// worker integration suite — stub the producer seam with a recording vi.fn and count
// the google-linked enqueues per fixture email (the first-link-ONLY notification
// proof, Pattern 4).
vi.mock("../workers/queues", () => ({
  mailQueue: { add: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("../api/middleware/rateLimit", () => ({
  limitOtpSend: vi.fn().mockResolvedValue(undefined),
  limitOtpVerify: vi.fn().mockResolvedValue(undefined),
}));

// The env seam (google.auth.service.test.ts idiom): the REAL parsed .env spreads
// first; the GOOGLE_* trio is forced on (this suite never probes the inert door —
// 16-03 owns that) and ADMIN_EMAILS becomes a getter over a hoisted holder the admin
// probe mutates with its own suffix-scoped entry. The owner's real allowlist (and the
// real admin row it names) is never read or written by this suite — the 15-03
// snapshot/restore discipline is not needed because no real ADMIN row is touched.
const envMock = vi.hoisted(() => ({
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
        return envMock.clientId;
      },
      get GOOGLE_CLIENT_SECRET() {
        return envMock.clientSecret;
      },
      get GOOGLE_REDIRECT_URI() {
        return envMock.redirectUri;
      },
      get ADMIN_EMAILS() {
        return envMock.allowlist;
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

/** The google-linked enqueue count recorded by the producer-seam mock for one email. */
function googleLinkedAddsFor(email: string): number {
  return vi
    .mocked(mailQueue.add)
    .mock.calls.filter(
      (call): call is [string, GoogleLinkedJob] =>
        call[0] === "google-linked" && call[1].to === email,
    ).length;
}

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

// --- chain + fixture helpers -------------------------------------------------------------

/** Mints a fresh single-use state cookie via /google/start; returns the replay pair
 * plus the nonce the consent URL carried. */
async function mintState(): Promise<{ pair: string; nonce: string }> {
  const start = await request(app).get("/api/auth/google/start").redirects(0);
  expect(start.status).toBe(302);
  const line = cookieLine(captureCookies(start), OAUTH_STATE_COOKIE);
  const payload = JSON.parse(
    Buffer.from(rawValue(line), "base64url").toString("utf8"),
  ) as { nonce: string };
  return { pair: cookiePair(line), nonce: payload.nonce };
}

/** Fires the callback for a minted state pair (the exchanger stub must be set first). */
function runCallback(pair: string, nonce: string): Promise<request.Response> {
  return request(app)
    .get("/api/auth/google/callback")
    .query({ code: `stub-code-${nonce.slice(0, 8)}`, state: nonce })
    .set("Cookie", pair)
    .redirects(0);
}

const claimsFor = (
  email: string,
  sub: string,
  verified = true,
): GoogleClaims => ({
  sub,
  email,
  emailVerified: verified,
  displayName: "Google Name",
});

/** An OTP-door provenance fixture row: canonical email, profile complete, googleId
 * NULL (no backfill — every pre-phase row looks like this). */
async function createOtpFixtureUser(email: string): Promise<string> {
  const row = await prisma.user.create({
    data: { email, displayName: "Link Fixture", hostel: "BH2", batch: 2026 },
    select: { id: true },
  });
  fixtureUserIds.push(row.id);
  return row.id;
}

// --- guarded cleanup (CR-01: a failed beforeAll must never wipe the shared branch) -------

const fixtureUserIds: string[] = [];

afterAll(async () => {
  // Child-first, fixture-guarded: only THIS suite's suffix-scoped rows — including
  // the googleId-bearing rows and their RefreshToken children. Messages → rooms →
  // listings (the RESTRICT chain), then favorites, session rows, then the users.
  if (fixtureUserIds.length > 0) {
    await prisma.message.deleteMany({
      where: { room: { listing: { sellerId: { in: fixtureUserIds } } } },
    });
    await prisma.chatRoom.deleteMany({
      where: { listing: { sellerId: { in: fixtureUserIds } } },
    });
    await prisma.listing.deleteMany({
      where: { sellerId: { in: fixtureUserIds } },
    });
    await prisma.favorite.deleteMany({
      where: { userId: { in: fixtureUserIds } },
    });
    await prisma.refreshToken.deleteMany({
      where: { userId: { in: fixtureUserIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: fixtureUserIds } } });
  }
  await prisma.$disconnect();
});

// --- the persistence proofs ---------------------------------------------------------------

describe("google.link.db — first-link persistence (roadmap criterion 2, AUTH-08)", () => {
  it("first Google sign-in on an OTP-door row lands in the SAME account — the row delta is exactly googleId and the listing/favorite/chat-membership fixtures survive untouched", async () => {
    const email = `glink-main-${suffix}@lnmiit.ac.in`;
    const fixtureId = await createOtpFixtureUser(email);
    const sub = `google-sub-${suffix}-main`;

    // Fixture integrity surface: one Listing owned by the user, one Favorite by the
    // user, one ChatRoom membership (a peer buyer opens a room on the user's listing).
    const listing = await prisma.listing.create({
      data: {
        sellerId: fixtureId,
        slug: `glink-fixture-${suffix}`,
        title: "Link integrity lamp",
        description: "Created by google.link.db.test.ts",
        category: "MISC",
        price: 100_000,
        condition: "GOOD",
        hostel: "BH2",
      },
      select: { id: true },
    });
    await prisma.favorite.create({
      data: { userId: fixtureId, listingId: listing.id },
    });
    const peer = await prisma.user.create({
      data: { email: `glink-peer-${suffix}@lnmiit.ac.in` },
      select: { id: true },
    });
    fixtureUserIds.push(peer.id);
    await prisma.chatRoom.create({
      data: { listingId: listing.id, buyerId: peer.id, sellerId: fixtureId },
      select: { id: true },
    });

    // The pre-callback row snapshot — the AFTER row must match it everywhere except
    // googleId (+ the @updatedAt stamp the write legitimately advances).
    const before = await prisma.user.findUniqueOrThrow({
      where: { id: fixtureId },
    });

    exchangerStub.exchange.mockResolvedValue(claimsFor(email, sub));
    const { pair, nonce } = await mintState();
    const res = await runCallback(pair, nonce);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/");

    // The SAME row — identical id, the delta is exactly googleId: email, displayName
    // (the Google claims carry "Google Name" — the link must NOT overwrite it),
    // role, hostel, batch, bannedAt, tokenVersion, createdAt all byte-equal.
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: fixtureId },
    });
    expect(after.googleId).toBe(sub);
    expect(after.email).toBe(before.email);
    expect(after.displayName).toBe(before.displayName);
    expect(after.displayName).not.toBe("Google Name");
    expect(after.role).toBe(before.role);
    expect(after.role).toBe("STUDENT"); // the link path never touches role (Pitfall 5)
    expect(after.hostel).toBe(before.hostel);
    expect(after.batch).toBe(before.batch);
    expect(after.bannedAt).toBeNull();
    expect(after.tokenVersion).toBe(before.tokenVersion);
    expect(after.createdAt).toEqual(before.createdAt);

    // Exactly ONE row for the email (no duplicate minted).
    expect(await prisma.user.count({ where: { email } })).toBe(1);

    // Fixtures survived untouched.
    expect(await prisma.listing.count({ where: { sellerId: fixtureId } })).toBe(
      1,
    );
    expect(await prisma.favorite.count({ where: { userId: fixtureId } })).toBe(
      1,
    );
    expect(
      await prisma.chatRoom.count({ where: { sellerId: fixtureId } }),
    ).toBe(1);

    // First link: exactly ONE google-linked notification, payload = recipient only.
    expect(googleLinkedAddsFor(email)).toBe(1);
  });

  it("second sign-in with a NEW code but the SAME sub resolves the SAME row via the googleId branch — no second row and NO second notification (first link only)", async () => {
    const email = `glink-again-${suffix}@lnmiit.ac.in`;
    const fixtureId = await createOtpFixtureUser(email);
    const sub = `google-sub-${suffix}-again`;

    exchangerStub.exchange.mockResolvedValue(claimsFor(email, sub));
    const first = await mintState();
    const firstRes = await runCallback(first.pair, first.nonce);
    expect(firstRes.status).toBe(302);
    expect(firstRes.headers.location).toBe("/");
    expect(googleLinkedAddsFor(email)).toBe(1);

    // Second sign-in: fresh state cookie (a NEW authorization code in the real flow),
    // SAME sub — the bySub branch must hit without a second link write.
    const second = await mintState();
    const secondRes = await runCallback(second.pair, second.nonce);
    expect(secondRes.status).toBe(302);
    expect(secondRes.headers.location).toBe("/");

    expect(await prisma.user.count({ where: { email } })).toBe(1);
    const row = await prisma.user.findUniqueOrThrow({
      where: { id: fixtureId },
    });
    expect(row.googleId).toBe(sub);
    expect(row.displayName).toBe("Link Fixture");
    // The re-link stayed SILENT: still exactly one notification after two sign-ins.
    expect(googleLinkedAddsFor(email)).toBe(1);
  });

  it("two concurrent FIRST sign-ins (Promise.allSettled) converge on ONE row with googleId written and EXACTLY ONE notification — the raced path stays silent (AUTH-08 race-proofing, Pattern 4)", async () => {
    const email = `glink-race-${suffix}@lnmiit.ac.in`;
    await createOtpFixtureUser(email);
    const sub = `google-sub-${suffix}-race`;

    // Two INDEPENDENT chains (their own state cookies) for the same email + sub,
    // fired concurrently — the conditional updateMany is the only serialization point.
    exchangerStub.exchange.mockResolvedValue(claimsFor(email, sub));
    const stateA = await mintState();
    const stateB = await mintState();
    const [resA, resB] = await Promise.allSettled([
      runCallback(stateA.pair, stateA.nonce),
      runCallback(stateB.pair, stateB.nonce),
    ]);
    const fulfilled = [resA, resB].map((r) =>
      r.status === "fulfilled" ? r.value : null,
    );
    for (const res of fulfilled) {
      expect(res).not.toBeNull();
      expect(res!.status).toBe(302);
      expect(res!.headers.location).toBe("/");
    }

    // Convergence: exactly ONE row carrying OUR sub — the loser's count-0 re-read
    // proceeded on the winner's row (raced, silent).
    expect(await prisma.user.count({ where: { email } })).toBe(1);
    const row = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(row.googleId).toBe(sub);
    expect(row.displayName).toBe("Link Fixture");

    // Exactly ONE notification — the count-0 racer enqueued nothing.
    expect(googleLinkedAddsFor(email)).toBe(1);
  });
});

describe("google.link.db — fail-closed persistence (AUTH-07/08/11)", () => {
  it("an unverified Google email fails closed to no link AND no create — campus landing, zero rows, zero notifications", async () => {
    const email = `glink-unver-${suffix}@lnmiit.ac.in`;
    exchangerStub.exchange.mockResolvedValue(
      claimsFor(email, `google-sub-${suffix}-unver`, false),
    );
    const { pair, nonce } = await mintState();
    const res = await runCallback(pair, nonce);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/auth?oauth=campus");
    // No link, no create — the gate fired BEFORE any lookup.
    expect(await prisma.user.count({ where: { email } })).toBe(0);
    expect(
      captureCookies(res).find((c) => c.startsWith("mp_at=")),
    ).toBeUndefined();
    expect(googleLinkedAddsFor(email)).toBe(0);
  });

  it("a banned row never gains googleId, never mints a fresh clean row, and never receives a session (suspended landing)", async () => {
    const email = `glink-banned-${suffix}@lnmiit.ac.in`;
    const fixtureId = await createOtpFixtureUser(email);
    await prisma.user.update({
      where: { id: fixtureId },
      data: { bannedAt: new Date() },
    });
    exchangerStub.exchange.mockResolvedValue(
      claimsFor(email, `google-sub-${suffix}-banned`),
    );
    const { pair, nonce } = await mintState();
    const res = await runCallback(pair, nonce);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/auth?oauth=suspended");
    // Row unchanged: still exactly one row, still banned, still googleId-null.
    const rows = await prisma.user.findMany({ where: { email } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(fixtureId);
    expect(rows[0]!.bannedAt).not.toBeNull();
    expect(rows[0]!.googleId).toBeNull();
    // No session, no notification.
    expect(
      captureCookies(res).find((c) => c.startsWith("mp_at=")),
    ).toBeUndefined();
    expect(googleLinkedAddsFor(email)).toBe(0);
  });

  it("an allowlisted email creating via Google lands role ADMIN (create-path stamp, AUTH-11)", async () => {
    const email = `glink-admin-${suffix}@lnmiit.ac.in`;
    const sub = `google-sub-${suffix}-admin`;
    envMock.allowlist = [email]; // suffix-scoped allowlist entry; reset below
    try {
      exchangerStub.exchange.mockResolvedValue(claimsFor(email, sub));
      const { pair, nonce } = await mintState();
      const res = await runCallback(pair, nonce);
      expect(res.status).toBe(302);
      // Created row: displayName from Google, hostel/batch null → needs-profile →
      // the route lands /auth/profile (D-02's existing state machine). Re-pinned
      // (17-02 AUTH-13): the minted state carries from="/" (the embed default —
      // no deep link), so the emit leg now carries it encoded on the Location.
      // Same landing screen, same post-completion target ("/") — byte-moved by
      // the validated carrier, never a weakened assertion (re-pin never neuter).
      expect(res.headers.location).toBe("/auth/profile?from=%2F");
      const row = await prisma.user.findUniqueOrThrow({ where: { email } });
      fixtureUserIds.push(row.id);
      expect(row.googleId).toBe(sub);
      expect(row.role).toBe("ADMIN"); // the create-path stamp (Pitfall 5)
      expect(row.displayName).toBe("Google Name"); // create carries the profile field
    } finally {
      envMock.allowlist = [];
    }
  });

  it("a row whose googleId is already a DIFFERENT sub → error landing; the stored googleId is preserved (conflicting principal, T-16-11)", async () => {
    const email = `glink-conflict-${suffix}@lnmiit.ac.in`;
    const fixtureId = await createOtpFixtureUser(email);
    const ownerSub = `google-sub-${suffix}-owner`;
    await prisma.user.update({
      where: { id: fixtureId },
      data: { googleId: ownerSub },
    });
    exchangerStub.exchange.mockResolvedValue(
      claimsFor(email, `google-sub-${suffix}-attacker`),
    );
    const { pair, nonce } = await mintState();
    const res = await runCallback(pair, nonce);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/auth?oauth=error");
    const row = await prisma.user.findUniqueOrThrow({
      where: { id: fixtureId },
    });
    expect(row.googleId).toBe(ownerSub); // NEVER overwritten by the incoming sub
    expect(
      captureCookies(res).find((c) => c.startsWith("mp_at=")),
    ).toBeUndefined();
    expect(googleLinkedAddsFor(email)).toBe(0);
  });
});

// --- source assertion (T-16-12) -----------------------------------------------------------
// The linking atomicity mitigation is structural: the resolution's ONLY User writes
// are the conditional updateMany (the serialization point) and the create-with-re-read
// — an unconditional plain update would reopen the check-then-write race the house
// discipline exists to close. Pinned against the service SOURCE so a regression is a
// loud suite failure, not a silent reintroduction.

const serviceSource = readFileSync(
  new URL("./google.auth.service.ts", import.meta.url),
  "utf8",
);

describe("google.link.db — resolution write-shape source assertion (T-16-12)", () => {
  it("the google resolution writes User only via the conditional updateMany (googleId: null predicate) and the create — no unconditional plain update exists", () => {
    expect(serviceSource).toContain("prisma.user.updateMany(");
    expect(serviceSource).toContain("googleId: null"); // the conditional predicate
    expect(serviceSource).toContain("prisma.user.create(");
    // The anti-pattern probe: a plain unconditional prisma.user.update( must never
    // appear in the resolution (updateMany( does not match this regex — the "("
    // lands immediately after "update").
    expect(serviceSource).not.toMatch(/prisma\.user\.update\(/);
  });
});
