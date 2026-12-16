/// <reference types="node" />
// ^ REQUIRED: client tsconfig pins "types": ["vite/client"], so node:fs types
//   do not load ambiently (the tokenHygiene.test.ts header note; triple-slash
//   loads the hoisted @types/node for THIS file only).
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../stores/session";
import { useTheme } from "../stores/theme";
// 21-01 GREEN: the module is minted in the adjacent feat commit — the RED
// caught-dynamic-import idiom (16-02) re-pins to the plain static import.
import {
  HERO_IMAGE,
  HERO_IMAGE_DARK,
  HERO_IMAGE_MOBILE,
  HERO_IMAGE_MOBILE_DARK,
} from "./heroImage";
import { LandingPage } from "./LandingPage";

const LANDING_HEADLINE = "The campus marketplace, verified.";
const LANDING_TITLE = "LNMIIT Marketplace — the campus marketplace, verified";
const HERO_ALT =
  "The LNMIIT Marketplace feed — real listings from the campus board.";

// Theme-matched desktop (2880x1800) + mobile (780x1128) captures of the
// seeded CYCLES feed uploaded to Cloudinary "site" folder; in-page srcs ride
// f_auto,q_auto while og:image in index.html uses w_1200,h_630,c_fill of
// the light desktop capture.
const REAL_HERO_SRC =
  "https://res.cloudinary.com/eja6wua5/image/upload/f_auto,q_auto/v1797418751/site/zsundgubmpvicrear4vi.png";
const REAL_HERO_DARK_SRC =
  "https://res.cloudinary.com/eja6wua5/image/upload/f_auto,q_auto/v1797418756/site/mmlzinoc6uezxlqlefez.png";
const REAL_HERO_MOBILE_SRC =
  "https://res.cloudinary.com/eja6wua5/image/upload/f_auto,q_auto/v1797418757/site/aobtv02wug0xq2xiqare.png";
const REAL_HERO_MOBILE_DARK_SRC =
  "https://res.cloudinary.com/eja6wua5/image/upload/f_auto,q_auto/v1797418758/site/o0ks0pfiaijbbampdhvy.png";
const REAL_HERO_WIDTH = 2880;
const REAL_HERO_HEIGHT = 1800;
const REAL_HERO_MOBILE_WIDTH = 780;
const REAL_HERO_MOBILE_HEIGHT = 1128;

// Source-scan anchors (the tokenHygiene INDEX_HTML idiom): cwd-based
// resolution, not import.meta.url — `npm test` and the quick-run both
// execute from the repo root; the src fallback covers a client-root cwd.
function findClientSrc(): string {
  const candidates = [
    join(process.cwd(), "apps", "client", "src"),
    join(process.cwd(), "src"),
  ];
  for (const candidate of candidates) {
    if (
      statSync(join(candidate, "landing", "LandingPage.tsx"), {
        throwIfNoEntry: false,
      })
    ) {
      return candidate;
    }
  }
  throw new Error(`Could not locate apps/client/src from cwd ${process.cwd()}`);
}

const CLIENT_SRC = findClientSrc();
const LANDING_MODULE = join(CLIENT_SRC, "landing", "LandingPage.tsx");
const INDEX_HTML = join(CLIENT_SRC, "..", "index.html");
const LANDING_SOURCE = readFileSync(LANDING_MODULE, "utf8");
// Nyquist gap closure: the lazy-route mechanism (LAND-06 "lazy route") lives
// in the mount host, not the landing module — the source-scan idiom extended
// to App.tsx.
const APP_SOURCE = readFileSync(join(CLIENT_SRC, "App.tsx"), "utf8");

// The landing renders ZERO queries — session states are seeded directly on
// the store (no fetch mock; the App boot splash owns "loading", so the
// landing never renders in that state and no branch skeleton exists).
function seedSession(status: "authenticated" | "needs-profile" | "anonymous") {
  useSession.setState({
    status,
    user:
      status === "anonymous"
        ? null
        : {
            id: "u1",
            email: "student@lnmiit.ac.in",
            displayName: "Test Student",
            hostel: "BH1",
            batch: 2023,
            role: "STUDENT",
          },
  });
}

function renderLanding() {
  return render(
    <MemoryRouter>{LandingPage ? <LandingPage /> : null}</MemoryRouter>,
  );
}

// The hero visual frame carries the explicit data-slot="hero-frame" seam.
function queryHeroFrame(): HTMLElement | null {
  return document.querySelector<HTMLElement>('main [data-slot="hero-frame"]');
}

// Session-branch CTA shapes (LAND-05) + the landing title pin, asserted with
// queryAllByRole/ bare querySelector reads so RED stays a bare AssertionError
// (the 17-02/19-05 TAP-parseability lessons). Since 21-03 the page
// legitimately echoes its CTA labels in the nav (and, from Task 2, the
// closing row + footer) — the session-branch pins scope to the HERO CTA row
// (the first main section) so "exactly one primary CTA" stays the hero's
// contract; the nav-scoped pins live in the S0 describe below.
describe("LandingPage (21-01 LAND-05/LAND-07)", () => {
  beforeEach(() => {
    // jsdom persists document.title across cases — reset so the title pin
    // observes the mechanism, not the previous case.
    document.title = "";
  });

  afterEach(() => {
    cleanup();
  });

  it("the authenticated session renders exactly one primary CTA, Open the marketplace, pointing at /browse", () => {
    seedSession("authenticated");
    renderLanding();
    // Hero-scoped: the nav echoes the label from 21-03 (S0 shows the same
    // open button) — the hero CTA row carries exactly one.
    const hero = document.querySelector("main > section");
    expect(hero).not.toBeNull();
    const open = within(hero as HTMLElement).getAllByRole("link", {
      name: "Open the marketplace",
    });
    expect(open).toHaveLength(1);
    expect(open[0]?.getAttribute("href")).toBe("/browse");
    // No join pitch for a signed-in member — page-wide.
    expect(
      screen.queryAllByRole("link", { name: "Join the marketplace" }),
    ).toHaveLength(0);
    // The hero copy track leads: the headline h1 sits in the landing main.
    expect(document.querySelector("main h1")?.textContent ?? "").toBe(
      LANDING_HEADLINE,
    );
  });

  it("the needs-profile session renders the identical signed-in CTA variant", () => {
    seedSession("needs-profile");
    renderLanding();
    const hero = document.querySelector("main > section");
    expect(hero).not.toBeNull();
    const open = within(hero as HTMLElement).getAllByRole("link", {
      name: "Open the marketplace",
    });
    expect(open).toHaveLength(1);
    expect(open[0]?.getAttribute("href")).toBe("/browse");
    expect(
      screen.queryAllByRole("link", { name: "Join the marketplace" }),
    ).toHaveLength(0);
  });

  it("the anonymous session renders the join/browse CTA pair pointing at /auth and /browse", () => {
    seedSession("anonymous");
    renderLanding();
    const hero = document.querySelector("main > section");
    expect(hero).not.toBeNull();
    const heroScope = within(hero as HTMLElement);
    const join = heroScope.getAllByRole("link", {
      name: "Join the marketplace",
    });
    expect(join).toHaveLength(1);
    expect(join[0]?.getAttribute("href")).toBe("/auth");
    const browse = heroScope.getAllByRole("link", { name: "Browse listings" });
    expect(browse).toHaveLength(1);
    expect(browse[0]?.getAttribute("href")).toBe("/browse");
  });

  it("the landing sets its document title to the landing title constant", () => {
    seedSession("anonymous");
    renderLanding();
    expect(document.title).toBe(LANDING_TITLE);
  });

  it("the five title surfaces carry ONE finalized string and the h1 matches its module constant (the 21-04 equality pin)", () => {
    // The hallmark close's single-sourcing proof (21-04): the finalized
    // title string has exactly one source per surface — the fs title tag,
    // the og:title + twitter:title mirrors, the module's title constant,
    // and the rendered document.title after mount — and the h1 renders the
    // module's headline constant verbatim. The module constants are
    // source-scanned (not re-declared here) so this pin proves the module
    // source IS the single source.
    seedSession("anonymous");
    renderLanding();
    const html = readFileSync(INDEX_HTML, "utf8");
    const titleTag = /<title>([^<]+)<\/title>/.exec(html)?.[1];
    expect(titleTag).toBeDefined();
    const ogTitle = /<meta\b[^>]*property="og:title"[^>]*>/
      .exec(html)?.[0]
      ?.match(/content="([^"]*)"/)?.[1];
    const twitterTitle = /<meta\b[^>]*name="twitter:title"[^>]*>/
      .exec(html)?.[0]
      ?.match(/content="([^"]*)"/)?.[1];
    const moduleTitle = LANDING_SOURCE.match(
      /const LANDING_TITLE = "([^"]+)"/,
    )?.[1];
    const moduleHeadline = LANDING_SOURCE.match(
      /const LANDING_HEADLINE = "([^"]+)"/,
    )?.[1];
    expect(ogTitle).toBeDefined();
    expect(twitterTitle).toBeDefined();
    expect(moduleTitle).toBeDefined();
    expect(moduleHeadline).toBeDefined();
    // The five title surfaces agree.
    expect(ogTitle).toBe(titleTag);
    expect(twitterTitle).toBe(titleTag);
    expect(moduleTitle).toBe(titleTag);
    expect(document.title).toBe(titleTag);
    // The headline surfaces: the module constant renders verbatim as the h1.
    expect(document.querySelector("main h1")?.textContent ?? "").toBe(
      moduleHeadline,
    );
  });
});

// ---------------------------------------------------------------------------
// 21-03 Task 1 pin census: S0 nav, S1 Stage hero frame/fade, the mount
// settle, the capture-pending seam, and the module absence census.
// ---------------------------------------------------------------------------

describe("S0 nav (21-03)", () => {
  beforeEach(() => {
    document.title = "";
  });

  afterEach(() => {
    cleanup();
  });

  it("the wordmark self-links the root path; the signed-out nav shows the quiet browse link + join button", () => {
    seedSession("anonymous");
    renderLanding();
    const header = document.querySelector("header");
    expect(header).not.toBeNull();
    const nav = within(header as HTMLElement);
    const wordmark = nav.getByRole("link", {
      name: "LNMIIT Marketplace home",
    });
    expect(wordmark.getAttribute("href")).toBe("/");
    // The quiet link rides the ListingDetailPage quiet-link recipe with the
    // hidden-below-sm pair (the hero secondary CTA carries the target on
    // mobile, UI-SPEC S0).
    const quiet = nav.getByRole("link", { name: "Browse listings" });
    expect(quiet.getAttribute("href")).toBe("/browse");
    expect(quiet?.className).toContain("hidden");
    expect(quiet?.className).toContain("sm:inline-flex");
    expect(quiet?.className).toContain("hover:text-foreground");
    const join = nav.getByRole("link", { name: "Join the marketplace" });
    expect(join.getAttribute("href")).toBe("/auth");
  });

  it("the signed-in nav shows only the open button (no quiet link, no join pitch)", () => {
    seedSession("authenticated");
    renderLanding();
    const header = document.querySelector("header");
    expect(header).not.toBeNull();
    const nav = within(header as HTMLElement);
    const open = nav.getAllByRole("link", { name: "Open the marketplace" });
    expect(open).toHaveLength(1);
    expect(open[0]?.getAttribute("href")).toBe("/browse");
    expect(nav.queryByRole("link", { name: "Browse listings" })).toBeNull();
    expect(
      nav.queryByRole("link", { name: "Join the marketplace" }),
    ).toBeNull();
  });
});

describe("S1 Stage hero — frame, wash, fade (21-03)", () => {
  beforeEach(() => {
    document.title = "";
  });

  afterEach(() => {
    cleanup();
    // Restore the REAL capture values (21-05): the module baseline is the
    // populated seam now, not the plan-03 empty state.
    HERO_IMAGE.src = REAL_HERO_SRC;
    HERO_IMAGE.width = REAL_HERO_WIDTH;
    HERO_IMAGE.height = REAL_HERO_HEIGHT;
  });

  it("with empty seam fields the img is absent and the muted wash fills the reserved frame", () => {
    // The 21-05 GREEN filled the seam with the real capture, so this case
    // establishes its own empty-seam precondition by mutation (the plan-03
    // module baseline retired); the describe afterEach restores the real
    // values — no cross-case leak.
    HERO_IMAGE.src = "";
    HERO_IMAGE.width = 0;
    HERO_IMAGE.height = 0;
    seedSession("anonymous");
    renderLanding();
    expect(screen.queryByRole("img")).toBeNull();
    const frame = queryHeroFrame();
    expect(frame).not.toBeNull();
    // The Stage showcase plate geometry (un-cropped 16:10, no right-bleed).
    expect(frame?.className).toContain("rounded-xl");
    expect(frame?.className).toContain("bg-card");
    expect(frame?.className).toContain("ring-foreground/10");
    expect(frame?.className).toContain("overflow-hidden");
    expect(frame?.className).not.toContain("lg:mr-[calc(50%-50vw)]");
    const cropBox = frame?.firstElementChild;
    expect(cropBox?.className).toContain("aspect-[65/94]");
    expect(cropBox?.className).toContain("sm:aspect-[16/10]");
    expect(cropBox?.className).toContain("overflow-hidden");
    expect(cropBox?.className).toContain("rounded-lg");
    // The wash fills the frame (the pulse's keyframes override the declared
    // opacity — the wash stays visibly breathing while unloaded).
    const wash = frame?.querySelector(".bg-muted.animate-pulse.opacity-0");
    expect(wash).not.toBeNull();
  });

  it("the mount settle rides exactly the hero copy block and the visual frame (the page's ONLY entrance)", () => {
    seedSession("anonymous");
    renderLanding();
    const settled = document.querySelectorAll("main .motion-safe\\:animate-in");
    expect(settled).toHaveLength(2);
    for (const el of settled) {
      expect(el.classList.contains("fade-in")).toBe(true);
      expect(el.classList.contains("slide-in-from-bottom-2")).toBe(true);
      expect(el.classList.contains("duration-(--motion-enter)")).toBe(true);
      expect(el.classList.contains("ease-(--ease-standard)")).toBe(true);
    }
  });

  it("the one mount settle: the MOTION-02 enter recipe appears exactly twice in the module (copy block + frame)", () => {
    const hits =
      LANDING_SOURCE.match(
        /duration-\(--motion-enter\) ease-\(--ease-standard\) fade-in slide-in-from-bottom-2 motion-safe:animate-in/g,
      ) ?? [];
    expect(hits).toHaveLength(2);
  });

  it("the unloaded wash triple is ONE contiguous literal outside cn (the ListingCard census discipline)", () => {
    expect(LANDING_SOURCE).toContain(
      'const HERO_IMG_UNLOADED_CLASSES = "bg-muted animate-pulse opacity-0";',
    );
  });

  it("absence census: no stagger/delay utilities, no scroll-reveal APIs, no catch-all transition in the landing module", () => {
    // The tree-wide motionHygiene gate scans tests too (its own source is
    // built by split concatenation for the same reason) — the banned
    // catch-all literal is composed here so this absence pin mirrors the
    // gate without tripping it (the 21-02 gate-hygiene lesson).
    const bannedCatchAll = ["transition", "all"].join("-");
    expect(LANDING_SOURCE).not.toContain("animation-delay");
    expect(LANDING_SOURCE).not.toContain("delay-");
    expect(LANDING_SOURCE).not.toContain("IntersectionObserver");
    expect(LANDING_SOURCE).not.toContain("whileInView");
    expect(LANDING_SOURCE).not.toContain("addEventListener");
    expect(LANDING_SOURCE).not.toContain(bannedCatchAll);
  });

  it("the landing title constant equals the static <title> tag (the 21-02 handoff equality)", () => {
    const match = LANDING_SOURCE.match(/const LANDING_TITLE = "([^"]+)"/);
    expect(match).not.toBeNull();
    const html = readFileSync(INDEX_HTML, "utf8");
    const titleMatch = html.match(/<title>([^<]+)<\/title>/);
    expect(titleMatch?.[1]).toBe(match?.[1]);
  });
});

// The populated-seam cases mutate the exported HERO_IMAGE object's fields
// (the const guards reassignment, not mutation) and restore the REAL capture
// values afterEach (21-05: the module baseline is the populated seam now) —
// no cross-case leak into the wash-only or App suites.
describe("S1 hero visual — populated HERO_IMAGE seam (21-03)", () => {
  const POPULATED_SRC =
    "https://res.cloudinary.com/lnmiit-demo/image/upload/v1764000000/site/hero-feed.jpg";

  beforeEach(() => {
    document.title = "";
    HERO_IMAGE.src = POPULATED_SRC;
    HERO_IMAGE.width = 1440;
    HERO_IMAGE.height = 900;
  });

  afterEach(() => {
    HERO_IMAGE.src = REAL_HERO_SRC;
    HERO_IMAGE.width = REAL_HERO_WIDTH;
    HERO_IMAGE.height = REAL_HERO_HEIGHT;
    cleanup();
  });

  it("the hero img carries the LCP attribute contract: fetchpriority high, NO loading attr, real dimensions, descriptive alt", () => {
    seedSession("anonymous");
    renderLanding();
    const img = screen.getByRole("img", { name: HERO_ALT });
    expect(img.getAttribute("fetchpriority")).toBe("high");
    expect(img.hasAttribute("loading")).toBe(false);
    expect(img.getAttribute("width")).toBe("1440");
    expect(img.getAttribute("height")).toBe("900");
    // Unloaded at mount (jsdom never fetches): the wash triple holds the
    // reserved frame until the load flips it.
    expect(img.className).toContain("bg-muted");
    expect(img.className).toContain("animate-pulse");
    expect(img.className).toContain("opacity-0");
    expect(img.className).toContain("object-cover");
  });

  it("the load fade: onLoad flips the wash to opacity-100 once per load", () => {
    seedSession("anonymous");
    renderLanding();
    const img = screen.getByRole("img", { name: HERO_ALT });
    expect(img.className).toContain("opacity-0");
    fireEvent.load(img);
    expect(img.className).toContain("opacity-100");
    expect(img.className).not.toContain("animate-pulse");
    expect(img.className).not.toContain("opacity-0");
  });

  it("onError keeps the wash: the img unmounts and the muted wash fills the reserved frame (no broken-image chrome, no collapse)", () => {
    seedSession("anonymous");
    renderLanding();
    const img = screen.getByRole("img", { name: HERO_ALT });
    fireEvent.error(img);
    expect(screen.queryByRole("img")).toBeNull();
    const frame = queryHeroFrame();
    expect(frame).not.toBeNull();
    const wash = frame?.querySelector(".bg-muted.animate-pulse.opacity-0");
    expect(wash).not.toBeNull();
  });

  it("a cache-hit capture reveals without onLoad (the buried-raster callback ref consult)", () => {
    const completeSpy = vi
      .spyOn(HTMLImageElement.prototype, "complete", "get")
      .mockReturnValue(true);
    const widthSpy = vi
      .spyOn(HTMLImageElement.prototype, "naturalWidth", "get")
      .mockReturnValue(1440);
    try {
      seedSession("anonymous");
      renderLanding();
      const img = screen.getByRole("img", { name: HERO_ALT });
      // The commit-phase consult already flipped the fade — no load event.
      expect(img.className).toContain("opacity-100");
      expect(img.className).not.toContain("opacity-0");
      expect(img.className).not.toContain("animate-pulse");
    } finally {
      completeSpy.mockRestore();
      widthSpy.mockRestore();
    }
  });
});

// ---------------------------------------------------------------------------
// 21-05: the REAL capture asset contract — the module values themselves,
// unmocked (the plan-03 mutation-based cases above stay as the attr-mechanism
// proof; zero assertions deleted). RED here was the empty seam (the plan-03
// baseline: src "" / 0 / 0), gate-validated RED_EVIDENCE_OK; GREEN filled
// HERO_IMAGE from the Cloudinary upload response and re-pinned the literal
// URL + real dims below. Assertions ride bare querySelector/scalar reads
// (never waitFor/getByRole on a failing seam) so RED stayed a parseable TAP
// AssertionError (17-02 lesson).
// ---------------------------------------------------------------------------
describe("S1 hero visual — the real capture asset (21-05)", () => {
  beforeEach(() => {
    document.title = "";
    useTheme.setState({ resolved: "light" });
  });

  afterEach(() => {
    useTheme.setState({ resolved: "light" });
    cleanup();
  });

  it("the module seam carries the real capture: a non-empty absolute Cloudinary URL with real dimensions", () => {
    // Scalar-first: the module fields are the RED surface — the empty seam
    // fails the first assertion before any render work.
    expect(HERO_IMAGE.src).not.toBe("");
    expect(HERO_IMAGE.src.startsWith("https://res.cloudinary.com/")).toBe(true);
    expect(HERO_IMAGE.width).toBeGreaterThan(0);
    expect(HERO_IMAGE.height).toBeGreaterThan(0);
  });

  it("the img mounts the real module fields unmocked: width and height attrs equal the module values", () => {
    seedSession("anonymous");
    renderLanding();
    // The img mounts only from a truthy src — the bare querySelector keeps a
    // RED failure a bare AssertionError (no prettyDOM dump in the TAP stream).
    const img = document.querySelector("main img");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("src")).toBe(HERO_IMAGE.src);
    expect(img?.getAttribute("width")).toBe(String(HERO_IMAGE.width));
    expect(img?.getAttribute("height")).toBe(String(HERO_IMAGE.height));
    expect(img?.getAttribute("fetchpriority")).toBe("high");
    expect(img?.hasAttribute("loading")).toBe(false);
    expect(img?.getAttribute("alt")).toBe(HERO_ALT);
  });

  it("the module values are the real upload-response literals (public_id site/zsundgubmpvicrear4vi, 2880x1800 source capture)", () => {
    expect(HERO_IMAGE.src).toBe(REAL_HERO_SRC);
    expect(HERO_IMAGE.width).toBe(REAL_HERO_WIDTH);
    expect(HERO_IMAGE.height).toBe(REAL_HERO_HEIGHT);
  });

  it("wires dark desktop (2880x1800) and light/dark mobile (780x1128) captures via theme state and <picture> <source>", () => {
    expect(HERO_IMAGE_DARK).toEqual({
      src: REAL_HERO_DARK_SRC,
      width: REAL_HERO_WIDTH,
      height: REAL_HERO_HEIGHT,
    });
    expect(HERO_IMAGE_MOBILE).toEqual({
      src: REAL_HERO_MOBILE_SRC,
      width: REAL_HERO_MOBILE_WIDTH,
      height: REAL_HERO_MOBILE_HEIGHT,
    });
    expect(HERO_IMAGE_MOBILE_DARK).toEqual({
      src: REAL_HERO_MOBILE_DARK_SRC,
      width: REAL_HERO_MOBILE_WIDTH,
      height: REAL_HERO_MOBILE_HEIGHT,
    });

    seedSession("anonymous");
    const view = renderLanding();
    const lightSource = document.querySelector("main picture source");
    expect(lightSource?.getAttribute("media")).toBe("(max-width: 639px)");
    expect(lightSource?.getAttribute("srcset")).toBe(HERO_IMAGE_MOBILE.src);
    expect(document.querySelector("main img")?.getAttribute("src")).toBe(
      HERO_IMAGE.src,
    );

    useTheme.setState({ resolved: "dark" });
    view.rerender(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>,
    );
    const darkSource = document.querySelector("main picture source");
    expect(darkSource?.getAttribute("media")).toBe("(max-width: 639px)");
    expect(darkSource?.getAttribute("srcset")).toBe(HERO_IMAGE_MOBILE_DARK.src);
    expect(document.querySelector("main img")?.getAttribute("src")).toBe(
      HERO_IMAGE_DARK.src,
    );
  });
});

// ---------------------------------------------------------------------------
// 21-03 Task 2 pin census: S2 trust band, S3 steps, S4 closing, S5 footer,
// and the page-wide absence gates (single-band, no forms, social-proof
// structures never minted).
// ---------------------------------------------------------------------------

describe("S2-S5 sections (21-03 Task 2)", () => {
  beforeEach(() => {
    document.title = "";
  });

  afterEach(() => {
    cleanup();
  });

  it("the trust band names both address shapes verbatim in mono stamp chips with the ONE verified echo", () => {
    seedSession("anonymous");
    renderLanding();
    expect(screen.getByText("Only LNMIIT addresses get in").tagName).toBe("H2");
    expect(
      screen.getByText(
        "Sign-in requires an institute address, so every seller and buyer is LNMIIT.",
      ),
    ).not.toBeNull();
    for (const chipText of ["you@lnmiit.ac.in", "26uad23@cse.lnmiit.ac.in"]) {
      const chip = screen.getByText(chipText);
      expect(chip.tagName).toBe("SPAN");
      expect(chip.className).toContain("font-mono");
      expect(chip.className).toContain("rounded-xs");
      expect(chip.className).toContain("bg-card");
      expect(chip.className).toContain("border-border");
    }
    // The caption's BadgeCheck is the page's ONE sanctioned accent echo:
    // primary ink, aria-hidden (decorative — the caption text carries it).
    const caption = screen.getByText("Both address shapes sign in.");
    const svg = caption.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    const svgClass = svg?.getAttribute("class") ?? "";
    expect(svgClass).toContain("text-primary");
    expect(svgClass).toContain("size-4");
    expect(document.querySelectorAll("main svg.text-primary")).toHaveLength(1);
  });

  it("the trust band is the page's ONLY paper-change section (source census === 1 — a second band would be a features/proof violation)", () => {
    const hits = LANDING_SOURCE.match(/bg-secondary/g) ?? [];
    expect(hits).toHaveLength(1);
    seedSession("anonymous");
    renderLanding();
    expect(document.querySelectorAll("main .bg-secondary")).toHaveLength(1);
  });

  it("how-it-works renders a REAL ordered list with exactly the three pinned stages", () => {
    seedSession("anonymous");
    renderLanding();
    expect(screen.getByText("How it works").tagName).toBe("H2");
    const ol = screen.getByRole("list");
    const items = within(ol).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    // Titles are h3 (the Typography item/step-title role); lines verbatim.
    const step1Title = screen.getByText("Verify with your LNMIIT email");
    expect(step1Title.tagName).toBe("H3");
    expect(step1Title.closest("li")?.textContent).toContain(
      "Sign in with Google or a one-time code sent to your institute address.",
    );
    const step2Title = screen.getByText("Browse or post in minutes");
    expect(step2Title.tagName).toBe("H3");
    expect(step2Title.closest("li")?.textContent).toContain(
      "Search the feed by hostel and category, then post your own with photos.",
    );
    const step3Title = screen.getByText("Meet on campus to swap");
    expect(step3Title.tagName).toBe("H3");
    expect(step3Title.closest("li")?.textContent).toContain(
      "Settle the price in chat, then hand it over between lectures.",
    );
  });

  it("the closing statement mirrors the hero's session-aware CTAs (same labels and targets per state, size lg)", () => {
    seedSession("anonymous");
    renderLanding();
    expect(screen.getByText("The board is already full.").tagName).toBe("H2");
    expect(
      screen.getByText(
        "What your batch is selling right now is one click away.",
      ),
    ).not.toBeNull();
    // Parity is structural (one shared CTA row component) — pinned by
    // comparing each section's full link signature (label|href), which also
    // proves nothing else snuck links into either section.
    const sections = document.querySelectorAll("main > section");
    const hero = sections[0];
    const closing = sections[sections.length - 1] as HTMLElement;
    const signature = (scope: Element) =>
      Array.from(scope.querySelectorAll("a")).map(
        (a) => `${a.textContent}|${a.getAttribute("href")}`,
      );
    expect(signature(closing)).toEqual(signature(hero));
    const closingJoin = within(closing).getByRole("link", {
      name: "Join the marketplace",
    });
    expect(closingJoin.className).toContain("h-9");
  });

  it("the signed-in closing renders one CTA and the hero parity still holds", () => {
    seedSession("authenticated");
    renderLanding();
    const sections = document.querySelectorAll("main > section");
    const hero = sections[0];
    const closing = sections[sections.length - 1] as HTMLElement;
    const signature = (scope: Element) =>
      Array.from(scope.querySelectorAll("a")).map(
        (a) => `${a.textContent}|${a.getAttribute("href")}`,
      );
    expect(signature(closing)).toEqual(signature(hero));
    expect(
      within(closing).getAllByRole("link", { name: "Open the marketplace" }),
    ).toHaveLength(1);
    expect(
      within(closing).queryByRole("link", { name: "Join the marketplace" }),
    ).toBeNull();
  });

  it("the footer colophon: wordmark + tagline, three real links with the signed-out Sign in, campus line verbatim", () => {
    seedSession("anonymous");
    renderLanding();
    const footer = document.querySelector("footer");
    expect(footer).not.toBeNull();
    const colophon = within(footer as HTMLElement);
    expect(
      colophon.getAllByRole("link", { name: "LNMIIT Marketplace home" }),
    ).toHaveLength(1);
    expect(screen.getByText("The LNMIIT campus marketplace.")).not.toBeNull();
    expect(
      colophon
        .getByRole("link", { name: "Browse listings" })
        .getAttribute("href"),
    ).toBe("/browse");
    expect(
      colophon.getByRole("link", { name: "Safety tips" }).getAttribute("href"),
    ).toBe("/safety");
    expect(
      colophon.getByRole("link", { name: "Sign in" }).getAttribute("href"),
    ).toBe("/auth");
    expect(
      screen.getByText(
        "Made for The LNM Institute of Information Technology, Jaipur.",
      ),
    ).not.toBeNull();
  });

  it("the signed-in footer hides the Sign in link (the session branch reaches the colophon)", () => {
    seedSession("authenticated");
    renderLanding();
    const footer = document.querySelector("footer");
    expect(footer).not.toBeNull();
    const colophon = within(footer as HTMLElement);
    expect(colophon.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(
      colophon
        .getByRole("link", { name: "Browse listings" })
        .getAttribute("href"),
    ).toBe("/browse");
    expect(
      colophon.getByRole("link", { name: "Safety tips" }).getAttribute("href"),
    ).toBe("/safety");
  });

  it("absence: no form/input element anywhere in the module (no waitlist/email capture — the close is the job)", () => {
    for (const token of ["<form", "<input", "<textarea", "<select"]) {
      expect(LANDING_SOURCE).not.toContain(token);
    }
    seedSession("anonymous");
    renderLanding();
    expect(document.querySelector("form, input, textarea, select")).toBeNull();
  });

  it("absence: no social-proof structures (no testimonial/subscription markup; the single-band gate above closes the rest)", () => {
    for (const token of [
      "testimonial",
      "review",
      "rating",
      "subscriber",
      "waitlist",
      "app-store",
      "logo-wall",
    ]) {
      expect(LANDING_SOURCE.toLowerCase()).not.toContain(token);
    }
  });
});

// ---------------------------------------------------------------------------
// Nyquist gap closure (phase-close audit): two LAND surfaces the executed
// suites left unpinned. Additive describes only — zero existing assertions
// touched (the 21-03/21-05 additive-pin discipline).
// ---------------------------------------------------------------------------

// LAND-01 names four hero surfaces: headline (≤7 words), ONE-SENTENCE VALUE
// LINE, one primary CTA, and the real product visual. The headline, CTA, and
// visual are pinned by the describes above; the value line was not. This pin
// closes that edge: the lead renders verbatim from the module constant
// (single-sourced, not re-declared here) as the h1's immediate sibling,
// before the CTA row.
describe("S1 hero copy contract (nyquist gap closure, LAND-01)", () => {
  beforeEach(() => {
    document.title = "";
  });

  afterEach(() => {
    cleanup();
  });

  it("the hero copy track: headline ≤7 words, the one-sentence value line verbatim between the h1 and the CTA row", () => {
    seedSession("anonymous");
    renderLanding();
    const h1 = document.querySelector("main h1");
    expect(h1).not.toBeNull();
    // The headline holds the ≤7-word contract.
    const words = (h1?.textContent ?? "").trim().split(/\s+/);
    expect(words.length).toBeLessThanOrEqual(7);
    // The value line is the h1's immediate next sibling <p>, before the CTA
    // row — the above-the-fold order the requirement composes.
    const copyTrack = h1?.parentElement;
    expect(copyTrack).not.toBeNull();
    const children = Array.from(copyTrack?.children ?? []);
    expect(children[1]?.tagName).toBe("P");
    // The line is the MODULE's constant — the source scan (not a re-declared
    // literal) proves the module remains the single source.
    const moduleLead = LANDING_SOURCE.match(
      /const LANDING_LEAD =\s*"([^"]+)"/,
    )?.[1];
    expect(moduleLead).toBeDefined();
    expect(children[1]?.textContent).toBe(moduleLead);
    // ONE sentence: it ends with the full stop and carries no mid-line break.
    expect(children[1]?.textContent?.endsWith(".")).toBe(true);
    expect(children[1]?.textContent?.includes(". ")).toBe(false);
    // The CTA row follows the value line (the primary action after the pitch).
    expect(children[2]?.tagName).toBe("DIV");
    expect(
      children[2]?.querySelectorAll("a").length ?? 0,
    ).toBeGreaterThanOrEqual(1);
  });
});

// LAND-06's "lazy route" clause: the landing chunk rides React.lazy +
// Suspense fallback=null (the tree's FIRST lazy route, 21-01) with the
// module-scope prefetch warm. Through-App route pins exercise the mechanism
// implicitly; nothing pinned the mechanism itself — a refactor back to a
// static import (a new loading chrome, a lost prefetch) would have passed
// every suite. Source-scan pins (the tokenHygiene INDEX_HTML idiom) close it.
// WR-01 re-pin (21-REVIEW): the mechanism is the retry-capable loader — the
// memoized module record (prefetch + lazy share ONE fetch), its
// rejection-clearing catch, the per-attempt lazy factory, and the silenced
// prefetch. The old verbatim statement pins died with the mechanism they
// pinned; each property re-pins to the new mechanism below (re-pin never
// neuter), and the failure-recovery behavior itself is pinned behaviorally
// in App.landingRecovery.test.tsx.
describe("the lazy-route mechanism (nyquist gap closure, LAND-06)", () => {
  it("the landing mounts through React.lazy + Suspense fallback=null with the module-scope prefetch warm, outside AppShell", () => {
    // The retry-capable loader cluster (WR-01), pinned by prettier-stable
    // shape fragments (the IN-01 lesson: verbatim statement pins break on
    // any refactor): the shared module record, its memoized fetch, the
    // rejection-clearing catch, and the per-attempt lazy factory.
    expect(APP_SOURCE).toContain("function loadLanding()");
    expect(APP_SOURCE).toContain("landingChunk ??=");
    expect(APP_SOURCE).toContain('import("./landing/LandingPage")');
    expect(APP_SOURCE).toContain("landingChunk = null");
    expect(APP_SOURCE).toContain(
      "const makeLandingLazy = () => lazy(() => loadLanding());",
    );
    // The prefetch is the silenced warm-up (WR-01): same loader, handled
    // rejection — a prefetch failure is non-actionable at module scope.
    expect(APP_SOURCE).toContain("void loadLanding().catch(() => {});");
    // The landing route element (IN-01 fix, 21-REVIEW): pinned STRUCTURALLY
    // now — the slice runs from the path="/" route to the NEXT <Route, not a
    // fixed 500-char window (the old window had 78 chars of headroom; the
    // next AppShell occurrence sat at offset +578, so any growth of the
    // inter-route comment would flip the pin spuriously). The root path
    // renders the WR-01 recovery host.
    const routeIdx = APP_SOURCE.indexOf('path="/"');
    expect(routeIdx).toBeGreaterThan(-1);
    const routeBlock = APP_SOURCE.slice(
      routeIdx,
      APP_SOURCE.indexOf("<Route", routeIdx),
    );
    expect(routeBlock).toContain("<LandingRoute />");
    // The landing sits OUTSIDE AppShell — its route block carries no shell
    // wrapper (the through-App pin asserts the rendered absence; this pins
    // the arrangement source).
    expect(routeBlock).not.toContain("AppShell");
    // The recovery host owns the Suspense arrangement (WR-01): the boundary
    // wraps a fallback={null} Suspense wrapping the per-attempt lazy page —
    // no skeleton, no spinner, no new loading chrome for the static page
    // (UI-SPEC lazy-chunk row). Pinned within LandingRoute's own body slice
    // (declaration to the App function that follows it).
    const routeFnIdx = APP_SOURCE.indexOf("function LandingRoute()");
    expect(routeFnIdx).toBeGreaterThan(-1);
    const routeFn = APP_SOURCE.slice(
      routeFnIdx,
      APP_SOURCE.indexOf("function App()", routeFnIdx),
    );
    expect(routeFn).toContain("LandingErrorBoundary");
    expect(routeFn).toContain("<Suspense fallback={null}>");
    expect(routeFn.indexOf("<Suspense fallback={null}>")).toBeLessThan(
      routeFn.indexOf("<LazyLanding />"),
    );
    expect(routeFn).toContain("</Suspense>");
    // The retry affordance re-issues the import in place (WR-01).
    expect(routeFn).toContain("void loadLanding().catch(() => {});");
    expect(routeFn).not.toContain("AppShell");
  });
});
