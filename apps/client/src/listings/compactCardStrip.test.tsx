import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderListings } from "../test/listings-ui";
import { CompactCardStrip } from "./compactCardStrip";

// Shared strip contract (UI-SPEC S2.3/S3.6): hidden-at-zero (no heading, no
// container), the same single card at 1, and w-40 compact-card anatomy (price
// 14px/600, one-line title) at 2+. Presentational — items arrive fully formed.

const ITEM_A = {
  slug: "hero-sprint-pro-ab12cd34",
  title: "Hero Sprint pro cycle",
  price: 150000, // → ₹1,500
  coverPublicId: "listings/abc123",
};

const ITEM_B = {
  slug: "cuddle-mattress-ef56ab78",
  title: "Cuddle mattress 6x3 that is quite a long title for one line",
  price: 0, // → Free
  coverPublicId: null,
};

afterEach(() => {
  cleanup();
});

describe("CompactCardStrip", () => {
  it("renders no DOM at zero items — no heading, no container", () => {
    const { container } = renderListings(
      <CompactCardStrip heading="Recently viewed" items={[]} />,
    );
    expect(container.hasChildNodes()).toBe(false);
    expect(screen.queryByText("Recently viewed")).toBeNull();
  });

  it("renders a single static card for one item with the strip anatomy", () => {
    const { container } = renderListings(
      <CompactCardStrip heading="Recently viewed" items={[ITEM_A]} />,
    );
    expect(screen.getByText("Recently viewed")).toBeTruthy();
    const links = container.querySelectorAll("a");
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute("href")).toBe(
      "/listings/hero-sprint-pro-ab12cd34",
    );
    expect(screen.getByText("₹1,500")).toBeTruthy();
    // Figures rule (10-UI-SPEC §5): the strip price is mono tabular —
    // jsdom performs no layout, so the class list IS the contract.
    const stripPrice = screen.getByText("₹1,500");
    expect(stripPrice.className).toContain("font-mono");
    expect(stripPrice.className).toContain("tabular-nums");
  });

  it("renders one compact card per item with price, truncated title, and the reserved image box", () => {
    const { container } = renderListings(
      <CompactCardStrip
        heading="More from this seller"
        items={[ITEM_A, ITEM_B]}
      />,
    );
    expect(screen.getByText("More from this seller")).toBeTruthy();
    const links = [...container.querySelectorAll("a")];
    expect(links).toHaveLength(2);
    // Free pricing copy + the full title in the title attr (one-line truncate
    // carries the visible text).
    expect(screen.getByText("Free")).toBeTruthy();
    const longTitle = screen.getByText(
      "Cuddle mattress 6x3 that is quite a long title for one line",
    );
    expect(longTitle.getAttribute("title")).toBe(ITEM_B.title);
    // Every card reserves the fixed image box; an unresolved/absent cover shows
    // the skeleton until the Cloudinary thumbnail resolves.
    expect(
      container.querySelectorAll('[data-slot="skeleton"]').length,
    ).toBeGreaterThan(0);
  });
});

// 20-01 Task 2 (MOTION-01): the strip tile Link gives the opacity hover step at
// the token duration (the Logo's established idiom for link-ish tiles).
// jsdom performs no layout — the class list IS the contract. Additive pin.
describe("CompactCardStrip — MOTION-01 tile hover recipe (20-01)", () => {
  it("the tile Link carries the opacity hover step at the token duration", () => {
    const { container } = renderListings(
      <CompactCardStrip heading="Recently viewed" items={[ITEM_A]} />,
    );
    const link = container.querySelector(
      'a[href="/listings/hero-sprint-pro-ab12cd34"]',
    );
    expect(link).not.toBeNull();
    expect(link?.className).toContain("transition-[opacity]");
    expect(link?.className).toContain("duration-(--motion-fast)");
    expect(link?.className).toContain("ease-(--ease-standard)");
    expect(link?.className).toContain("hover:opacity-90");
  });
});

// 20-04 Task 2 (MOTION-07, TDD RED→GREEN): StripImage gains the same token
// transition classes and the same buried-raster consult as the ListingCard
// cover — its onLoad-only detector is the latent cache-hit exposure the
// redesign fixes in both seams (a cache-hit strip photo completes before
// React attaches handlers and would otherwise stay buried at opacity-0).
// The Skeleton sibling render timing follows the loaded flip. jsdom never
// fetches, so the cache-hit case stubs the prototype fields the consult
// reads (mirroring the real field mutation) and restores them after.
// Additive cases; zero existing assertions touched.
describe("CompactCardStrip — MOTION-07 strip fade (20-04)", () => {
  it("the strip img carries the token transition classes in both states", () => {
    const { container } = renderListings(
      <CompactCardStrip heading="Recently viewed" items={[ITEM_A]} />,
    );
    const img = container.querySelector("img") as HTMLImageElement;
    for (const cls of [
      "transition-[opacity]",
      "duration-(--motion-base)",
      "ease-(--ease-standard)",
      "opacity-0",
    ]) {
      expect(img.className).toContain(cls);
    }
    fireEvent.load(img);
    expect(img.className).toContain("opacity-100");
    expect(img.className).not.toContain("opacity-0");
    // The transition classes ride in the loaded state too — one fade per photo.
    expect(img.className).toContain("transition-[opacity]");
    expect(img.className).toContain("duration-(--motion-base)");
    expect(img.className).toContain("ease-(--ease-standard)");
    // The Skeleton sibling follows the loaded flip — absent once loaded.
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(
      0,
    );
  });

  it("reveals a cache-hit strip photo through the mount-time consult — no load event, skeleton dropped", () => {
    const proto = HTMLImageElement.prototype as unknown as Record<
      string,
      PropertyDescriptor
    >;
    const savedComplete = Object.getOwnPropertyDescriptor(proto, "complete");
    const savedNaturalWidth = Object.getOwnPropertyDescriptor(
      proto,
      "naturalWidth",
    );
    Object.defineProperty(proto, "complete", {
      value: true,
      configurable: true,
    });
    Object.defineProperty(proto, "naturalWidth", {
      value: 640,
      configurable: true,
    });
    try {
      const { container } = renderListings(
        <CompactCardStrip heading="Recently viewed" items={[ITEM_A]} />,
      );
      const img = container.querySelector("img") as HTMLImageElement;
      expect(img.className).toContain("opacity-100");
      expect(img.className).not.toContain("opacity-0");
      expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(
        0,
      );
    } finally {
      if (savedComplete) {
        Object.defineProperty(proto, "complete", savedComplete);
      }
      if (savedNaturalWidth) {
        Object.defineProperty(proto, "naturalWidth", savedNaturalWidth);
      }
    }
  });
});
