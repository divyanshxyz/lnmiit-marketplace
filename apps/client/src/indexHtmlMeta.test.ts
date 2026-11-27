/// <reference types="node" />
// ^ REQUIRED: client tsconfig pins "types": ["vite/client"], so node:fs types do
//   not load ambiently (verified: TS2591 without this line). Triple-slash loads
//   the hoisted @types/node for THIS file only — the app's global scope stays
//   browser-only.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The index.html inventory suite (LAND-06, 21-UI-SPEC §Meta & Preload
// Inventory): every static meta row the share crawlers and the January link
// preview consume is pinned against the FILE SOURCE — the tokenHygiene
// source-scan idiom (INDEX_HTML via readFileSync, plain indexOf/expect
// assertions). The head is authored literals with no interpolation and no
// build-time substitution (Vite does not transform index.html meta content),
// so any drift — or an injected value — turns red mechanically (the T-21-02
// mitigation, executable form).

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
const INDEX_HTML = join(SRC_DIR, "..", "index.html");
const HTML = readFileSync(INDEX_HTML, "utf8");

// The pinned head literals (21-UI-SPEC §Meta & Preload Inventory).
const TITLE = "LNMIIT Marketplace — the campus marketplace, verified";
const DESCRIPTION =
  "The peer-to-peer classifieds board for verified LNMIIT institute addresses — browse listings, post what you no longer need, and meet on campus.";
// OQ3: the ONE pinned origin placeholder (RFC 2606 .invalid — structurally
// absolute, can never accidentally resolve). canonical + og:url are its ONLY
// occurrences; the Phase 22 host swap touches exactly those two rows.
const ORIGIN_PLACEHOLDER = "https://marketplace.lnmiit.invalid/";

// The og:image family literals (21-05 Task 2). The og:image URL is the
// ABSOLUTE Cloudinary delivery URL of the real feed capture, hand-authored
// with ONLY the deterministic transform trio — never the browser-grade
// automatic format/quality prefix the in-page hero may ride (RESEARCH
// Pitfall 4: crawler Accept sets are not browser-grade; a negotiated
// AVIF/WebP or a non-2xx can silently break the January link preview). The
// cloud-name + public-id segments land with the capture GREEN commit; these
// pins bind the SHAPE, so they hold unchanged across that fill.
const OG_IMAGE_ALT =
  "The LNMIIT Marketplace feed — real listings pinned to the campus board.";
const OG_TRANSFORM_TRIO = "w_1200,h_630,c_fill";

function escapeRegExp(source: string): string {
  return source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The full <meta ...> element carrying the exact selector attribute (e.g.
 * `name="description"`). [^>]* never matches the terminating `>` but DOES
 * match newlines, so prettier's wrapped long attributes parse fine. */
function metaElement(selector: string): string {
  const re = new RegExp(`<meta\\b[^>]*${escapeRegExp(selector)}[^>]*>`);
  const match = re.exec(HTML);
  expect(match, `meta element carrying ${selector} present`).not.toBeNull();
  return match![0];
}

function contentOf(element: string): string {
  const match = /content="([^"]*)"/.exec(element);
  expect(match, `content attribute present on: ${element}`).not.toBeNull();
  return match![1];
}

function titleTag(): string {
  const match = /<title>([^<]*)<\/title>/.exec(HTML);
  expect(match, "<title> element present").not.toBeNull();
  return match![1];
}

describe("index.html meta & preload inventory (LAND-06)", () => {
  it("the static title is the landing title, 60 chars or fewer", () => {
    const title = titleTag();
    expect(title).toBe(TITLE);
    expect(title.length).toBeLessThanOrEqual(60);
  });

  it("the meta description is the pinned string, 155 chars or fewer", () => {
    const description = contentOf(metaElement('name="description"'));
    expect(description).toBe(DESCRIPTION);
    expect(description.length).toBeLessThanOrEqual(155);
  });

  it("canonical and og:url share the ONE pinned origin placeholder — exactly two occurrences in the file", () => {
    const canonical = /<link\b[^>]*rel="canonical"[^>]*>/.exec(HTML);
    expect(canonical, "canonical link present").not.toBeNull();
    expect(/href="([^"]*)"/.exec(canonical![0])![1]).toBe(ORIGIN_PLACEHOLDER);
    expect(contentOf(metaElement('property="og:url"'))).toBe(
      ORIGIN_PLACEHOLDER,
    );
    // canonical === og:url pinned above; NO third copy may exist — the
    // Phase 22 origin swap must remain a two-row, one-string re-pin.
    const occurrences = HTML.split(ORIGIN_PLACEHOLDER).length - 1;
    expect(occurrences).toBe(2);
  });

  it("og:type is website and og:site_name is LNMIIT Marketplace", () => {
    expect(contentOf(metaElement('property="og:type"'))).toBe("website");
    expect(contentOf(metaElement('property="og:site_name"'))).toBe(
      "LNMIIT Marketplace",
    );
  });

  it("og:title mirrors the title tag and og:description mirrors the description (mirror = same string)", () => {
    expect(contentOf(metaElement('property="og:title"'))).toBe(titleTag());
    expect(contentOf(metaElement('property="og:description"'))).toBe(
      contentOf(metaElement('name="description"')),
    );
  });

  it("twitter:card is summary_large_image; twitter:title/description mirror their og counterparts", () => {
    expect(contentOf(metaElement('name="twitter:card"'))).toBe(
      "summary_large_image",
    );
    expect(contentOf(metaElement('name="twitter:title"'))).toBe(
      contentOf(metaElement('property="og:title"')),
    );
    expect(contentOf(metaElement('name="twitter:description"'))).toBe(
      contentOf(metaElement('property="og:description"')),
    );
  });

  it("the meta block sits after the title tag and before the pre-paint theme script, which still precedes the module script (THEME-02 belt-and-suspenders)", () => {
    const titleEnd = HTML.indexOf("</title>");
    const metaStart = HTML.indexOf('name="description"');
    const scriptStart = HTML.indexOf("Pre-paint theme");
    const moduleStart = HTML.indexOf('<script type="module"');
    expect(titleEnd).toBeGreaterThan(-1);
    expect(scriptStart).toBeGreaterThan(-1);
    expect(moduleStart).toBeGreaterThan(-1);
    expect(metaStart).toBeGreaterThan(titleEnd);
    expect(metaStart).toBeLessThan(scriptStart);
    expect(scriptStart).toBeLessThan(moduleStart);
  });

  it("EXACTLY ONE font preload exists, carrying as=font, type=font/woff2, the static un-hashed href, and crossorigin (the Pitfall-3 double-fetch guard)", () => {
    const preloads = [...HTML.matchAll(/<link\b[^>]*rel="preload"[^>]*>/g)].map(
      (match) => match[0],
    );
    expect(preloads.length).toBe(1);
    const preload = preloads[0];
    expect(preload).toContain('as="font"');
    expect(preload).toContain('type="font/woff2"');
    expect(preload).toContain('href="/fonts/fraunces-latin-wght-normal.woff2"');
    expect(preload).toContain("crossorigin");
  });

  it("no second preload sneaks in — one rel=preload occurrence file-wide (CONTEXT lock: the display face only)", () => {
    const occurrenceCount = HTML.split('rel="preload"').length - 1;
    expect(occurrenceCount).toBe(1);
  });
});

// The og:image family (21-05): the share fetchers' image rows, pinned against
// the file source the same way as every row above. RED here is the absent
// image family (the 21-02 baseline — og:image rows exist only after the
// capture GREEN commit adds them with the real uploaded asset's URL).
describe("index.html og:image family (21-05)", () => {
  it("og:image is the absolute Cloudinary delivery URL carrying ONLY the deterministic transform trio (no negotiation fragment)", () => {
    const ogImage = contentOf(metaElement('property="og:image"'));
    expect(ogImage.startsWith("https://res.cloudinary.com/")).toBe(true);
    expect(ogImage).toContain(`/image/upload/${OG_TRANSFORM_TRIO}/`);
    // Crawler determinism (RESEARCH Pitfall 4): the browser-grade automatic
    // format/quality fragments are the exact negation surface — their
    // presence in the crawler-facing URL is the Pitfall-4 class.
    expect(ogImage).not.toContain("f_auto");
    expect(ogImage).not.toContain("q_auto");
  });

  it("og:image:width and og:image:height pin the derived 1200x630 crop", () => {
    expect(contentOf(metaElement('property="og:image:width"'))).toBe("1200");
    expect(contentOf(metaElement('property="og:image:height"'))).toBe("630");
  });

  it("og:image:alt is the pinned share-image description verbatim", () => {
    expect(contentOf(metaElement('property="og:image:alt"'))).toBe(
      OG_IMAGE_ALT,
    );
  });

  it("twitter:image mirrors the og:image string exactly (mirror = same string)", () => {
    expect(contentOf(metaElement('name="twitter:image"'))).toBe(
      contentOf(metaElement('property="og:image"')),
    );
  });
});
