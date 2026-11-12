import { describe, expect, it } from "vitest";
import { envSchema } from "./env";

// Schema-level tests only — no process.exit here: importing env.ts evaluates the module,
// which is safe because vitest.setup.ts loaded the repo-root .env before this import.
const baseFixture = {
  NODE_ENV: "development",
  PORT: "3000",
  DATABASE_URL:
    "postgresql://user:password@project-pooler.region.aws.neon.tech/neondb?sslmode=require&connect_timeout=10",
  DIRECT_URL:
    "postgresql://user:password@project.region.aws.neon.tech/neondb?sslmode=require&connect_timeout=10",
  REDIS_URL: "rediss://default:fixture-token@redis.example.com:6379",
  UPSTASH_REDIS_REST_URL: "https://redis.example.com",
  UPSTASH_REDIS_REST_TOKEN: "fixture-rest-token",
  JWT_ACCESS_SECRET:
    "fixture-jwt-access-secret-0123456789abcdef0123456789abcdef0123456789abcdef",
  GMAIL_USER: "mailer@lnmiit.ac.in",
  GMAIL_APP_PASSWORD: "fixture-app-password",
  CLOUDINARY_CLOUD_NAME: "fixture-cloud",
  CLOUDINARY_API_KEY: "fixture-api-key",
  CLOUDINARY_API_SECRET: "fixture-api-secret",
};

describe("envSchema", () => {
  it("rejects an object missing DATABASE_URL", () => {
    const missing = { ...baseFixture, DATABASE_URL: undefined };
    expect(envSchema.safeParse(missing).success).toBe(false);
  });

  it("rejects a non-URL DATABASE_URL", () => {
    const bad = { ...baseFixture, DATABASE_URL: "not-a-url" };
    expect(envSchema.safeParse(bad).success).toBe(false);
  });

  it('coerces PORT "3000" to number 3000 and applies the CLIENT_URL default', () => {
    const parsed = envSchema.safeParse(baseFixture);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.PORT).toBe(3000);
      expect(parsed.data.CLIENT_URL).toBe("http://localhost:5173");
    }
  });

  it("requires each CLOUDINARY_* key — boot would fail fast without any of them (LIST-01)", () => {
    for (const key of [
      "CLOUDINARY_CLOUD_NAME",
      "CLOUDINARY_API_KEY",
      "CLOUDINARY_API_SECRET",
    ] as const) {
      const missing = { ...baseFixture, [key]: undefined };
      expect(envSchema.safeParse(missing).success).toBe(false);
    }
  });

  it("defaults the two Phase 3 caps (LISTING_DAILY_CAP 10, UPLOAD_SIGN_DAILY_CAP 50)", () => {
    const parsed = envSchema.safeParse(baseFixture);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.LISTING_DAILY_CAP).toBe(10);
      expect(parsed.data.UPLOAD_SIGN_DAILY_CAP).toBe(50);
    }
  });

  // SWEEP_DRY_RUN (04-03 Task 1): string-backed boolean — the dry-run-first gate for the
  // maintenance sweeps. The "false" case below is the load-bearing one: it proves the
  // enforcement flip (set the literal string "false" in .env + restart) is REACHABLE, not
  // aspirational — a z.coerce.boolean() parse would make it provably impossible.
  it("defaults SWEEP_DRY_RUN to true when absent (shipped dry-run default)", () => {
    const parsed = envSchema.safeParse(baseFixture);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.SWEEP_DRY_RUN).toBe(true);
    }
  });

  it('parses SWEEP_DRY_RUN "false" to boolean false — the enforcement flip is reachable', () => {
    const parsed = envSchema.safeParse({
      ...baseFixture,
      SWEEP_DRY_RUN: "false",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.SWEEP_DRY_RUN).toBe(false);
    }
  });

  it('parses SWEEP_DRY_RUN "true" to boolean true', () => {
    const parsed = envSchema.safeParse({
      ...baseFixture,
      SWEEP_DRY_RUN: "true",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.SWEEP_DRY_RUN).toBe(true);
    }
  });

  it('rejects non-literal SWEEP_DRY_RUN values ("TRUE"/"1"/"yes") — fail-fast, never silent coercion', () => {
    for (const bad of ["TRUE", "1", "yes"]) {
      const parsed = envSchema.safeParse({
        ...baseFixture,
        SWEEP_DRY_RUN: bad,
      });
      expect(parsed.success).toBe(false);
    }
  });

  // ADMIN_EMAILS (06-03, D-01): the single admin lever — CSV in the repo-root .env,
  // parsed through the SWEEP_DRY_RUN fail-fast transform shape. The key is OPTIONAL:
  // absent/empty parses to [] = empty allowlist = no admins, dashboard inert — an
  // expected state, NEVER a boot failure (the two cases below pin that).
  it("parses an absent ADMIN_EMAILS to [] — the key is optional, no boot failure", () => {
    const parsed = envSchema.safeParse(baseFixture);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.ADMIN_EMAILS).toEqual([]);
    }
  });

  it('parses an empty ADMIN_EMAILS "" to [] (inert dashboard, not an error)', () => {
    const parsed = envSchema.safeParse({ ...baseFixture, ADMIN_EMAILS: "" });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.ADMIN_EMAILS).toEqual([]);
    }
  });

  it("parses a single ADMIN_EMAILS address to a one-element list", () => {
    const parsed = envSchema.safeParse({
      ...baseFixture,
      ADMIN_EMAILS: "a@lnmiit.ac.in",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.ADMIN_EMAILS).toEqual(["a@lnmiit.ac.in"]);
    }
  });

  it("trims, lowercases, and drops empties from a messy CSV ADMIN_EMAILS", () => {
    const parsed = envSchema.safeParse({
      ...baseFixture,
      ADMIN_EMAILS: " A@LNMIIT.ac.in , b@lnmiit.ac.in ,,",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.ADMIN_EMAILS).toEqual([
        "a@lnmiit.ac.in",
        "b@lnmiit.ac.in",
      ]);
    }
  });

  // GATE-04/D-08 (15-03): the campus refine — every ADMIN_EMAILS entry must be a
  // campus address, checked with the ONE shared matcher (isCampusEmail from the
  // @lnm/shared barrel). Branch-domain admin entries are legal (the 15-01 widening);
  // a typo'd or non-campus entry fails the parse at boot — the fail-fast env contract
  // every other key already follows (IN-01 closure). The refine is every(), vacuously
  // true for []: the two empty-allowlist pins above are the tripwire that the empty
  // allowlist STAYS legal (no min(1), the key stays optional).
  it("parses a branch-domain ADMIN_EMAILS entry to itself — branch admins are legal (GATE-04/D-08)", () => {
    const parsed = envSchema.safeParse({
      ...baseFixture,
      ADMIN_EMAILS: "admin@cse.lnmiit.ac.in",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.ADMIN_EMAILS).toEqual(["admin@cse.lnmiit.ac.in"]);
    }
  });

  it("parses a mixed-case branch-domain ADMIN_EMAILS entry lowercased — the transform runs before the refine (CR-01)", () => {
    const parsed = envSchema.safeParse({
      ...baseFixture,
      ADMIN_EMAILS: "Admin@CSE.Lnmiit.Ac.In",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.ADMIN_EMAILS).toEqual(["admin@cse.lnmiit.ac.in"]);
    }
  });

  it("rejects a non-campus ADMIN_EMAILS entry — a typo'd allowlist fails fast at boot (GATE-04/D-08)", () => {
    const parsed = envSchema.safeParse({
      ...baseFixture,
      ADMIN_EMAILS: "admin@gmail.com",
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects lookalike-host ADMIN_EMAILS entries — the phase's signature lookalikes fail closed at the boot contract too (GATE-04)", () => {
    // The gmail probe samples the non-campus reject arm; these two sample the
    // lookalike arms the matcher table pins at the unit level — the boot refine
    // consumes the ONE matcher, so a lookalike admin entry (an elevation lever)
    // must crash the parse exactly like a gmail entry.
    for (const bad of [
      "admin@lnmiit.ac.in.evil.com",
      "admin@evil-lnmiit.ac.in",
    ]) {
      const parsed = envSchema.safeParse({ ...baseFixture, ADMIN_EMAILS: bad });
      expect(parsed.success).toBe(false);
    }
  });

  // STATIC_ROOT (07-01, D-03 same-origin production serving): the optional host-only key
  // gating the production static mount. Absent (the normal dev state) parses to undefined
  // = statics are never mounted; a present non-empty string passes through UNCHANGED —
  // the host sets an absolute container path (/app/apps/client/dist), and no transform
  // may alter it.
  it("parses an absent STATIC_ROOT to undefined — dev never mounts statics", () => {
    const parsed = envSchema.safeParse(baseFixture);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.STATIC_ROOT).toBeUndefined();
    }
  });

  it("passes a present STATIC_ROOT through unchanged (the host sets an absolute dist path)", () => {
    const parsed = envSchema.safeParse({
      ...baseFixture,
      STATIC_ROOT: "/app/apps/client/dist",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.STATIC_ROOT).toBe("/app/apps/client/dist");
    }
  });

  it("rejects an empty STATIC_ROOT — absent or absolute, never a blank string", () => {
    const parsed = envSchema.safeParse({ ...baseFixture, STATIC_ROOT: "" });
    expect(parsed.success).toBe(false);
  });

  // GOOGLE_* trio (16-01, D-03/Pitfall 8): the OAuth door keys join the GMAIL_* optional
  // shape — absent is the NORMAL state (the inert door: /google/start 302s to
  // /auth?oauth=unavailable, boot never crashes). A REQUIRED GOOGLE_* key would kill
  // every server suite on machines without them: env.ts exits(1) at import on a required
  // miss. The three absent pins mirror the STATIC_ROOT idiom; the passthrough pin proves
  // the values reach the exchanger byte-unchanged once the human pastes them (D-08).
  it("parses an absent GOOGLE_CLIENT_ID to undefined — the Google door is inert (D-03)", () => {
    const parsed = envSchema.safeParse(baseFixture);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(
        (parsed.data as Record<string, unknown>).GOOGLE_CLIENT_ID,
      ).toBeUndefined();
    }
  });

  it("parses an absent GOOGLE_CLIENT_SECRET to undefined — never boot-required (Pitfall 8)", () => {
    const parsed = envSchema.safeParse(baseFixture);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(
        (parsed.data as Record<string, unknown>).GOOGLE_CLIENT_SECRET,
      ).toBeUndefined();
    }
  });

  it("parses an absent GOOGLE_REDIRECT_URI to undefined — the door stays closed (D-03)", () => {
    const parsed = envSchema.safeParse(baseFixture);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(
        (parsed.data as Record<string, unknown>).GOOGLE_REDIRECT_URI,
      ).toBeUndefined();
    }
  });

  it("passes the GOOGLE_* trio through unchanged (the OAuth door is armed)", () => {
    const parsed = envSchema.safeParse({
      ...baseFixture,
      GOOGLE_CLIENT_ID: "fixture-client-id.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: "fixture-client-secret",
      GOOGLE_REDIRECT_URI: "http://localhost:5173/api/auth/google/callback",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect((parsed.data as Record<string, unknown>).GOOGLE_CLIENT_ID).toBe(
        "fixture-client-id.apps.googleusercontent.com",
      );
      expect(
        (parsed.data as Record<string, unknown>).GOOGLE_CLIENT_SECRET,
      ).toBe("fixture-client-secret");
      expect((parsed.data as Record<string, unknown>).GOOGLE_REDIRECT_URI).toBe(
        "http://localhost:5173/api/auth/google/callback",
      );
    }
  });

  it("still parses with each OPTIONAL key removed — the trio addition tightened nothing", () => {
    for (const key of ["GMAIL_USER", "GMAIL_APP_PASSWORD"] as const) {
      const parsed = envSchema.safeParse({ ...baseFixture, [key]: undefined });
      expect(parsed.success).toBe(true);
    }
  });
});
