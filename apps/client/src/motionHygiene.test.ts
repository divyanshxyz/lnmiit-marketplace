/// <reference types="node" />
// ^ REQUIRED: client tsconfig pins "types": ["vite/client"], so node:fs types do
//   not load ambiently (verified: TS2591 without this line — tokenHygiene.test.ts:1-5
//   precedent). Triple-slash loads the hoisted @types/node for THIS file only.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// THE motion-hygiene gate (MOTION-06 property discipline, 20-01 Task 1). The
// catch-all transition utility is banned tree-wide in client source: every
// animated property must be named explicitly (only transform/opacity/color
// animate — 20-UI-SPEC §MOTION-06, ROADMAP Phase 20 criterion 4). This suite
// is the executable form of that invariant — any future re-introduction turns
// `npm test` red mechanically (the T-15-04/T-15-05 tripwire lineage).
//
// Mechanics copied from packages/shared/src/campusGateHygiene.test.ts,
// generalized per 20-RESEARCH Pattern 6: repo-root resolution anchored on cwd
// (never import.meta.url — under vitest's transform it is not a file:// URL),
// recursive .ts/.tsx collection, forward-slashed repo-relative keys (the
// Windows host can never backslash its way past the equality checks), and the
// scan runs UNSTRIPPED over ALL files INCLUDING tests — gates cannot be
// smuggled past by tests.
//
// Scan scope is client-only (apps/client/src): the banned literal's subject
// lives in the client tree. The campus gate scans every workspace only because
// its subject (the gate matcher) is shared; this gate's subject is not.
//
// SELF-EXCLUSION DISCIPLINE: this gate's own source must never contain the
// banned literal verbatim — the tree-wide census in the phase's verify chain
// greps apps/client/src unstripped, comments included. The matcher below is
// therefore built by split concatenation (mirroring the campus gate's escaped-
// dot trick: its regex never matches its own source).

/** Resolves the repo root from cwd: a dir holding both apps/ and packages/. */
function findRepoRoot(): string {
  const candidates = [
    process.cwd(),
    join(process.cwd(), ".."),
    join(process.cwd(), "..", ".."),
  ];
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

/** Client sources only: apps/client/src/**\/*.ts + .tsx, tests included. */
function collectClientSources(): string[] {
  const src = join(REPO_ROOT, "apps", "client", "src");
  if (!statSync(src, { throwIfNoEntry: false })) {
    throw new Error(`Could not locate apps/client/src from ${REPO_ROOT}`);
  }
  return collectFiles(src, [".ts", ".tsx"]);
}

const CLIENT_SOURCES = collectClientSources();

/** Path relative to the repo root, always forward-slashed (Windows host). */
function relKey(full: string): string {
  return full
    .slice(REPO_ROOT.length)
    .replace(/^[/\\]+/, "")
    .replaceAll("\\", "/");
}

// Split concatenation: the literal never appears verbatim in this file.
const BANNED_CATCHALL_TRANSITION = new RegExp("transition" + "-all");

describe("motionHygiene (MOTION-06 property discipline — 20-01)", () => {
  it("collects the client source tree", () => {
    expect(CLIENT_SOURCES.length).toBeGreaterThan(0);
    expect(
      CLIENT_SOURCES.every((f) =>
        f.replaceAll("\\", "/").includes("apps/client/src/"),
      ),
    ).toBe(true);
  });

  it("finds ZERO catch-all transition utilities in the unstripped client tree (tests included)", () => {
    const violations: string[] = [];
    for (const file of CLIENT_SOURCES) {
      const content = readFileSync(file, "utf8");
      if (BANNED_CATCHALL_TRANSITION.test(content)) {
        violations.push(
          `${relKey(file)}: catch-all transition utility present`,
        );
      }
    }
    expect(violations).toEqual([]);
  });
});
