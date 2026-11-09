/// <reference types="node" />
// ^ REQUIRED: client tsconfig pins "types": ["vite/client"], so node:fs types do
//   not load ambiently (verified: TS2591 without this line). Triple-slash loads
//   the hoisted @types/node for THIS file only — the app's global scope stays
//   browser-only.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// THE token-hygiene gate (THEME-05 + THEME-03 invariants, Phase 9 unit 7).
// Every color/font/radius value lives in index.css's token blocks; components
// ride semantic utilities only. This suite is the executable form of that
// rule (UI-SPEC §Token Architecture & Hygiene Gate): it scans CLIENT SOURCE
// (tests included — gates cannot be smuggled past by tests), enforces the
// documented bg-black/50 scrim allowlist per-file, and pins the relational
// contrast invariants in BOTH themes with the validated OKLCH->WCAG math
// (linear sRGB direct — never the sRGB encode-gamma, which halves every
// ratio; 09-RESEARCH Pitfall 1).

// Anchor on cwd, not import.meta.url — under vitest's transform import.meta.url
// is not a file:// URL (TypeError at load). `npm test` and the quick-run
// (`npx vitest run --project client ...`) both execute from the repo root, so
// apps/client/src resolves there; the src fallback covers a client-root cwd.
function findSrcDir(): string {
  const candidates = [
    join(process.cwd(), "apps", "client", "src"),
    join(process.cwd(), "src"),
  ];
  for (const candidate of candidates) {
    if (statSync(join(candidate, "index.css"), { throwIfNoEntry: false })) {
      return candidate;
    }
  }
  throw new Error(`Could not locate apps/client/src from cwd ${process.cwd()}`);
}

const SRC_DIR = findSrcDir();
const INDEX_CSS = join(SRC_DIR, "index.css");
const INDEX_HTML = join(SRC_DIR, "..", "index.html");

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

/** Path relative to apps/client/src, always forward-slashed (Windows host). */
function relKey(full: string): string {
  return full
    .slice(SRC_DIR.length)
    .replace(/^[/\\]+/, "")
    .replaceAll("\\", "/");
}

const ALL_TSX = collectFiles(SRC_DIR, [".tsx"]);
const ALL_SRC = collectFiles(SRC_DIR, [".ts", ".tsx", ".css"]);

// Spec-verbatim raw-palette pattern (UI-SPEC §Token Architecture) — plus the
// bare whites/black handled separately below.
const RAW_PALETTE =
  /(bg|text|border|ring|fill|stroke|from|to|via|shadow|outline|divide|accent|caret|decoration)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-[0-9]/g;

// The ONLY raw exception (IN-01, 10-UI-SPEC §Token Architecture & Hygiene):
// theme-independent Dialog.Backdrop scrims at the EXACT "bg-black/50" alpha —
// per-file expected counts. Three-way mirror: this const <-> the index.css
// header comment <-> the UI-SPEC — updated together. The counts are byte-stable
// through Phase 10 (none of these 7 files opens this phase).
const BG_BLACK_SCRIM_ALLOWLIST: Record<string, number> = {
  "auth/ProfileScreen.tsx": 1,
  "admin/ModerationDialogs.tsx": 2,
  "listings/ListingFormPage.tsx": 1,
  "chats/OfferAmountDialog.tsx": 1,
  "chats/AcceptConfirmDialog.tsx": 1,
  "listings/ConfirmDeleteDialog.tsx": 1,
  "reports/ReportDialog.tsx": 1,
};

// Bare whites/black — WIDENED (IN-02, 10-UI-SPEC §Token Architecture & Hygiene):
// the full color-utility family against black|white, matching WITH or WITHOUT an
// alpha suffix. Phase 9 scanned only bg-white/text-white/bg-black; the widened
// family closes the gate gap (border-white, ring-black/20, shadow-white, … are
// contraband from now on). The ONLY exception (IN-01) is the exact "bg-black/50"
// scrim string riding the per-file allowlist below — the same family utility at
// any other alpha (bg-black/40, bg-white/50, text-black/80) is a raw hit.
const BARE =
  /\b(bg|text|border|ring|fill|stroke|from|to|via|shadow|outline|divide|accent|caret|decoration)-(black|white)(\/[0-9.]+)?\b/g;

interface RawHit {
  file: string;
  match: string;
}

function scanRawHits(): RawHit[] {
  const hits: RawHit[] = [];
  for (const full of ALL_TSX) {
    const file = relKey(full);
    const source = readFileSync(full, "utf8");
    for (const match of source.matchAll(RAW_PALETTE)) {
      hits.push({ file, match: match[0] });
    }
    let scrimCount = 0;
    for (const match of source.matchAll(BARE)) {
      // IN-01 exact-alpha: only the exact "bg-black/50" string counts toward the
      // allowlist — any other utility/alpha combination in the family is a hit.
      if (match[0] === "bg-black/50") {
        scrimCount += 1;
      } else {
        hits.push({ file, match: match[0] });
      }
    }
    const allowed = BG_BLACK_SCRIM_ALLOWLIST[file] ?? 0;
    if (scrimCount > allowed) {
      hits.push({
        file,
        match: `bg-black/<alpha> scrims: ${scrimCount} found, ${allowed} allowlisted`,
      });
    }
  }
  return hits;
}

describe("token hygiene (THEME-05)", () => {
  it("no raw palette utilities outside the bg-black/50 scrim allowlist (tests included in the scan)", () => {
    expect(scanRawHits()).toEqual([]);
  });

  it("no color literals in components: no oklch( or hex in any scanned .tsx", () => {
    const hits: RawHit[] = [];
    for (const full of ALL_TSX) {
      const source = readFileSync(full, "utf8");
      const oklchCount = [...source.matchAll(/oklch\(/g)].length;
      for (let i = 0; i < oklchCount; i += 1) {
        hits.push({ file: relKey(full), match: "oklch(" });
      }
      for (const match of source.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
        hits.push({ file: relKey(full), match: match[0] });
      }
    }
    expect(hits).toEqual([]);
  });

  it("no font-family declarations outside index.css", () => {
    const offenders = ALL_SRC.filter(
      (full) =>
        relKey(full) !== "index.css" &&
        /font-family\s*:/i.test(readFileSync(full, "utf8")),
    ).map(relKey);
    expect(offenders).toEqual([]);
  });

  it("zero rendered emoji: the comment-stripped scan is pinned to pictograph/dingbat blocks (Arrows excluded)", () => {
    // The character class is PINNED explicitly, not derived from Unicode emoji
    // data: the Arrows block (U+2190-U+21FF) stays OUTSIDE it because
    // auth.screens.test.tsx holds U+2192 in a test-name string that survives
    // the comment strip — arrows are typographic punctuation, not
    // emoji-as-icons. The two X-mark code comments (ImageUploader.tsx and its
    // test) are the known-good baseline the strip must produce.
    const EMOJI =
      /[\u2600-\u26FF\u2700-\u27BF\u{1F300}-\u{1F5FF}\u{1F600}-\u{1F64F}\u{1F900}-\u{1F9FF}\u{1FA70}-\u{1FAFF}]|\uFE0F/u;
    const hits: RawHit[] = [];
    for (const full of ALL_TSX) {
      const stripped = readFileSync(full, "utf8")
        .replaceAll(/\/\*[\s\S]*?\*\//g, "")
        .replaceAll(/\/\/[^\n]*/g, "");
      const match = EMOJI.exec(stripped);
      if (match) hits.push({ file: relKey(full), match: match[0] });
    }
    expect(hits).toEqual([]);
  });

  it("THEME-02 regression guard: the pre-paint theme script sits BEFORE the module script in index.html", () => {
    const html = readFileSync(INDEX_HTML, "utf8");
    const scriptIdx = html.indexOf("Pre-paint theme");
    const moduleIdx = html.indexOf('<script type="module"');
    expect(scriptIdx).toBeGreaterThan(-1);
    expect(moduleIdx).toBeGreaterThan(-1);
    expect(scriptIdx).toBeLessThan(moduleIdx);
  });
});

// ---------------------------------------------------------------------------
// Relational pair audit (THEME-03): tokens are contrast PAIRS, not colors.
// Parses index.css TEXT, extracts both token blocks, and asserts the spec's
// invariants in BOTH themes. The oklch parser is whitespace-tolerant —
// prettier wraps long declarations across lines, so whitespace inside
// oklch(...) must survive parsing; an unparseable value fails the audit
// rather than skipping silently.
// ---------------------------------------------------------------------------

const CSS_TEXT = readFileSync(INDEX_CSS, "utf8");

function extractBlock(css: string, opener: string): string {
  // Match the opener followed by its opening brace — the header comment also
  // mentions ":root" / ".dark" in prose, so a bare indexOf would anchor on
  // comment text and extract garbage.
  const escaped = opener.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`${escaped}\\s*\\{`).exec(css);
  expect(match, `${opener} { block present`).not.toBeNull();
  const openBrace = (match as RegExpExecArray).index + match![0].length - 1;
  let depth = 0;
  for (let i = openBrace; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(openBrace + 1, i);
    }
  }
  throw new Error(`Unbalanced braces in ${opener} block`);
}

/** Whitespace-tolerant oklch declaration parser: name -> [L, C, H]. */
function parseOklchTokens(
  block: string,
): Map<string, [number, number, number]> {
  const tokens = new Map<string, [number, number, number]>();
  const re =
    /--([a-z0-9-]+)\s*:\s*oklch\(\s*([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s*\)/g;
  for (const match of block.matchAll(re)) {
    tokens.set(match[1], [
      Number.parseFloat(match[2]),
      Number.parseFloat(match[3]),
      Number.parseFloat(match[4]),
    ]);
  }
  return tokens;
}

// OKLCH -> WCAG 2.x contrast. Constants: bottosson.github.io/posts/oklab
// (CC0). THE critical detail: WCAG luminance consumes the LINEAR sRGB values
// DIRECTLY — do NOT apply the sRGB encode-gamma (1.055*c^(1/2.4)-0.055), which
// encodes for display and HALVES every ratio (measured: 16.01 -> 6.04).
function oklchToLinearSrgb(
  L: number,
  C: number,
  Hdeg: number,
): [number, number, number] {
  const h = (Hdeg * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

function luminance(L: number, C: number, H: number): number {
  const [r, g, b] = oklchToLinearSrgb(L, C, H).map((c) =>
    Math.max(0, Math.min(1, c)),
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(
  fg: [number, number, number],
  bg: [number, number, number],
): number {
  const l1 = luminance(fg[0], fg[1], fg[2]);
  const l2 = luminance(bg[0], bg[1], bg[2]);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const ROOT_BLOCK = extractBlock(CSS_TEXT, ":root");
const DARK_BLOCK = extractBlock(CSS_TEXT, ".dark");
const ROOT_TOKENS = parseOklchTokens(ROOT_BLOCK);
const DARK_TOKENS = parseOklchTokens(DARK_BLOCK);

function requireToken(
  tokens: Map<string, [number, number, number]>,
  name: string,
  block: string,
): [number, number, number] {
  const value = tokens.get(name);
  expect(value, `--${name} parses as oklch in ${block}`).toBeDefined();
  return value as [number, number, number];
}

describe("relational pair audit (THEME-03)", () => {
  it("color-scheme declared per block: light in :root, dark in .dark", () => {
    expect(ROOT_BLOCK).toMatch(/color-scheme\s*:\s*light/);
    expect(DARK_BLOCK).toMatch(/color-scheme\s*:\s*dark/);
  });

  it("muted-foreground >= 4.5 vs card AND vs background, in both themes", () => {
    for (const [block, tokens] of [
      [":root", ROOT_TOKENS],
      [".dark", DARK_TOKENS],
    ] as const) {
      const mutedFg = requireToken(tokens, "muted-foreground", block);
      const card = requireToken(tokens, "card", block);
      const background = requireToken(tokens, "background", block);
      expect(
        contrast(mutedFg, card),
        `${block} mutedFg/card`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(mutedFg, background),
        `${block} mutedFg/background`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("primary-foreground >= 4.5 on primary, in both themes", () => {
    for (const [block, tokens] of [
      [":root", ROOT_TOKENS],
      [".dark", DARK_TOKENS],
    ] as const) {
      const primaryFg = requireToken(tokens, "primary-foreground", block);
      const primary = requireToken(tokens, "primary", block);
      expect(
        contrast(primaryFg, primary),
        `${block} primaryFg/primary`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("input outline >= 3 vs card and the most card-distinct of {border, input} — the ladder inverts per theme", () => {
    for (const [block, tokens, dark] of [
      [":root", ROOT_TOKENS, false],
      [".dark", DARK_TOKENS, true],
    ] as const) {
      const input = requireToken(tokens, "input", block);
      const border = requireToken(tokens, "border", block);
      const card = requireToken(tokens, "card", block);
      expect(
        contrast(input, card),
        `${block} input/card`,
      ).toBeGreaterThanOrEqual(3);
      // light: input DARKER than border; dark: input LIGHTER — the ladder
      // inverts, the assertion does not.
      if (dark) {
        expect(input[0], `${block} input L > border L`).toBeGreaterThan(
          border[0],
        );
      } else {
        expect(input[0], `${block} input L < border L`).toBeLessThan(border[0]);
      }
    }
  });

  it("success-foreground on success and warning-foreground on warning >= 4.5 (computed 4.74/8.42 and 5.97/9.95)", () => {
    for (const [block, tokens] of [
      [":root", ROOT_TOKENS],
      [".dark", DARK_TOKENS],
    ] as const) {
      const success = requireToken(tokens, "success", block);
      const successFg = requireToken(tokens, "success-foreground", block);
      const warning = requireToken(tokens, "warning", block);
      const warningFg = requireToken(tokens, "warning-foreground", block);
      expect(
        contrast(successFg, success),
        `${block} successFg/success`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(warningFg, warning),
        `${block} warningFg/warning`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("@theme inline declares the type-identity tokens: display, mono, heading->display", () => {
    const themeStart = CSS_TEXT.indexOf("@theme inline");
    expect(themeStart).toBeGreaterThan(-1);
    const themeBlock = extractBlock(
      CSS_TEXT.slice(themeStart),
      "@theme inline",
    );
    expect(themeBlock).toMatch(/--font-display\s*:/);
    expect(themeBlock).toMatch(/--font-mono\s*:/);
    expect(themeBlock).toMatch(/--font-heading\s*:\s*var\(--font-display\)/);
  });
});
