import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// THE campus-gate hygiene gate (GATE-01 criterion 5's mechanical proof, 15-02
// Task 3). The gate copy and the matcher now live in @lnm/shared; this suite is
// the executable form of the invariant that STAYS true forever after: the
// campus-domain literal is a contract definition, not something consumers
// re-type. Any future private copy, hand-rolled suffix check, or undeclared
// literal site turns `npm test` red mechanically (T-15-04/T-15-05 mitigation).
//
// Mechanics copied from apps/client/src/tokenHygiene.test.ts, generalized:
// repo-root resolution anchored on cwd (never import.meta.url — under vitest's
// transform it is not a file:// URL), recursive .ts/.tsx collection over
// apps/*/src + packages/*/src, and forward-slashed repo-relative keys (the
// equality comparisons below can never match a backslashed Windows path).
//
// Scan discipline: the file-count assertion strips comments (prose mentions in
// env.ts/admin-sync comments and seed fixtures must not trip it) and excludes
// test files plus the client fixture-helper dir; the assignment pin and the
// suffix-call tripwire run UNSTRIPPED over ALL files INCLUDING tests — gates
// cannot be smuggled past by tests.

/** Resolves the repo root from cwd: a dir holding both apps/ and packages/. */
function findRepoRoot(): string {
  const candidates = [process.cwd(), join(process.cwd(), "..")];
  for (const candidate of candidates) {
    const apps = statSync(join(candidate, "apps"), { throwIfNoEntry: false });
    const pkgs = statSync(join(candidate, "packages"), {
      throwIfNoEntry: false,
    });
    if (apps?.isDirectory() && pkgs?.isDirectory()) return candidate;
  }
  throw new Error(
    `Could not locate the repo root (apps/ + packages/) from cwd ${process.cwd()}`,
  );
}

const REPO_ROOT = findRepoRoot();

function collectFiles(dir: string, extensions: string[]): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectFiles(full, extensions));
    } else if (extensions.some((ext) => entry.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

/** Every workspace's src tree: apps/<ws>/src + packages/<ws>/src. */
function collectAllWorkspaceSources(): string[] {
  const out: string[] = [];
  for (const group of ["apps", "packages"]) {
    for (const ws of readdirSync(join(REPO_ROOT, group))) {
      const src = join(REPO_ROOT, group, ws, "src");
      if (statSync(src, { throwIfNoEntry: false })) {
        out.push(...collectFiles(src, [".ts", ".tsx"]));
      }
    }
  }
  return out;
}

const ALL_SOURCE = collectAllWorkspaceSources();

/** Path relative to the repo root, always forward-slashed (Windows host). */
function relKey(full: string): string {
  return full
    .slice(REPO_ROOT.length)
    .replace(/^[/\\]+/, "")
    .replaceAll("\\", "/");
}

function isTestFile(key: string): boolean {
  return /\.test\.tsx?$/.test(key);
}

/** The client fixture-helper dir: campus-shaped test emails by design. */
function isFixtureHelper(key: string): boolean {
  return key.startsWith("apps/client/src/test/");
}

/** Strip block + line comments (the file-count assertion's prose filter). */
function stripComments(source: string): string {
  return source
    .replaceAll(/\/\*[\s\S]*?\*\//g, "")
    .replaceAll(/\/\/[^\n]*/g, "");
}

// The domain-literal pattern (assertion 1). Note the escaped dots: this file's
// own source never contains the plain literal, so the gate cannot trip on itself.
const DOMAIN_LITERAL = /lnmiit\.ac\.in/g;

// The one-assignment pin (assertion 2): a const/let bound to a BARE at-optional
// domain string. Fixture emails carry prefixes inside the quotes; gate copy
// strings start with prose — neither can ever match this shape.
const DOMAIN_ASSIGNMENT = /(const|let)\s+\w+\s*=\s*["'`]@?lnmiit\.ac\.in["'`]/;

// The suffix-call tripwire (assertion 3): a dot-method suffix/inclusion call
// whose argument is a string literal containing the domain — the hand-rolled
// check this phase bans (lookalike-host exploitable; D-01 names it forbidden).
const LITERAL_SUFFIX_CALL =
  /\.(endsWith|startsWith|includes)\(\s*["'`][^"'`]*lnmiit\.ac\.in/;

// The ONLY contract-owner file: holds the matcher, the copy constants, and the
// ONE raw literal they derive from. Assertion 2 expects exactly this file.
const CONTRACT_OWNER = "packages/shared/src/schemas/auth.ts";

// Documented per-file allowlist for the comment-stripped file-count assertion
// (the tokenHygiene BG_BLACK_SCRIM_ALLOWLIST precedent — the escape hatch is a
// structured entry with a cited reason, never a loosened pattern):
// - CONTRACT_OWNER, max 6: 1 for the CAMPUS_DOMAIN const + 2 inside the D-03
//   gate value + 1 inside the D-04 mail template + 2 inside the D-05 hint value.
// - apps/client/src/auth/RequestOtpScreen.tsx, max 1: the D-07 placeholder
//   attribute — user-locked to stay (an example, not copy).
// - apps/client/src/landing/LandingPage.tsx, max 2: the LAND-03 trust-band
//   address specimens (21-03) — the committed 21-UI-SPEC Copywriting Contract
//   pins BOTH address shapes rendered verbatim in the mono chips; marketing
//   copy specimens, not gate logic (the matcher stays contract-owned here).
// Every entry must keep at least one actual hit (the stale-entry guard below),
// so a moved placeholder cannot leave dead allowlist rows.
const DOMAIN_LITERAL_ALLOWLIST: Record<string, number> = {
  [CONTRACT_OWNER]: 6,
  "apps/client/src/auth/RequestOtpScreen.tsx": 1,
  "apps/client/src/landing/LandingPage.tsx": 2,
};

describe("campus-gate hygiene (GATE-01 criterion 5)", () => {
  it("non-test source files hold no domain literal beyond the documented two-entry allowlist", () => {
    const violations: string[] = [];
    for (const full of ALL_SOURCE) {
      const key = relKey(full);
      if (isTestFile(key) || isFixtureHelper(key)) continue;
      const count = (
        stripComments(readFileSync(full, "utf8")).match(DOMAIN_LITERAL) ?? []
      ).length;
      const allowed = DOMAIN_LITERAL_ALLOWLIST[key];
      if (allowed === undefined) {
        if (count > 0) {
          violations.push(
            `${key}: ${count} domain-literal hit(s) outside the allowlist`,
          );
        }
      } else if (count === 0) {
        // Stale-entry guard: an entry with zero hits means its documented site
        // moved or vanished — the allowlist row is dead and must be updated.
        violations.push(
          `${key}: stale allowlist entry (0 hits, ${allowed} allowlisted)`,
        );
      } else if (count > allowed) {
        violations.push(
          `${key}: ${count} domain-literal hit(s) > ${allowed} allowlisted`,
        );
      }
    }
    expect(violations).toEqual([]);
  });

  it("exactly one bare-domain assignment exists tree-wide, in the shared contract owner (tests included)", () => {
    const hits = ALL_SOURCE.filter((full) =>
      DOMAIN_ASSIGNMENT.test(readFileSync(full, "utf8")),
    ).map(relKey);
    expect(hits).toEqual([CONTRACT_OWNER]);
    // Belt over the file-set check: the owner holds exactly ONE assignment (the
    // exported anchor) — a re-typed private constant beside it is still drift.
    const ownerMatches = (
      readFileSync(join(REPO_ROOT, CONTRACT_OWNER), "utf8").match(
        new RegExp(DOMAIN_ASSIGNMENT.source, "g"),
      ) ?? []
    ).length;
    expect(ownerMatches).toBe(1);
  });

  it("zero literal-argument suffix/inclusion calls on the domain tree-wide (tests included)", () => {
    const hits = ALL_SOURCE.filter((full) =>
      LITERAL_SUFFIX_CALL.test(readFileSync(full, "utf8")),
    ).map(relKey);
    expect(hits).toEqual([]);
  });
});
