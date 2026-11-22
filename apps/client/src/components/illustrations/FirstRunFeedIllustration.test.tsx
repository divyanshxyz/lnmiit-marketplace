/// <reference types="node" />
// ^ REQUIRED: client tsconfig pins "types": ["vite/client"], so node:fs types
//   do not load ambiently (the tokenHygiene.test.ts precedent — TS2591
//   without this line). Triple-slash loads the hoisted @types/node for THIS
//   file only; the app's global scope stays browser-only.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FirstRunFeedIllustration } from "./FirstRunFeedIllustration";

// SVG contract suite for STATES-05 illustration 3 of 3 — the first-run-feed
// pinned board (19-UI-SPEC §The Illustration System). Same pins as the other
// two illustration suites: the single svg root, the "0 0 120 96" viewBox,
// the aria-hidden + non-focusable decoration pair, the h-32 w-auto render
// height, flat geometry only, the explicit 1.5 stroke weight on every
// stroked shape, and the SOURCE-level gates: zero color literals, zero
// motion/blending tricks, one primary accent, and the rx≈2 silhouettes —
// plus the motif shapes (board outline, pinned tag, pin dot, empty tag
// outlines) pinned in source.

afterEach(cleanup);

/** Reads the component source, anchored on cwd (the tokenHygiene idiom —
 * import.meta.url is not a file:// URL under vitest's transform). */
function readSource(): string {
  const candidates = [
    join(
      process.cwd(),
      "apps",
      "client",
      "src",
      "components",
      "illustrations",
      "FirstRunFeedIllustration.tsx",
    ),
    join(
      process.cwd(),
      "src",
      "components",
      "illustrations",
      "FirstRunFeedIllustration.tsx",
    ),
  ];
  for (const candidate of candidates) {
    try {
      return readFileSync(candidate, "utf8");
    } catch {
      // Try the next candidate root.
    }
  }
  throw new Error(
    `Could not locate FirstRunFeedIllustration.tsx from cwd ${process.cwd()}`,
  );
}

describe("FirstRunFeedIllustration SVG contract (19-04 STATES-05)", () => {
  it("renders exactly one svg root with the contract attributes and render height", () => {
    const { container } = render(<FirstRunFeedIllustration />);
    const svgs = container.querySelectorAll("svg");
    expect(svgs).toHaveLength(1);
    const svg = svgs[0]!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 120 96");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("focusable")).toBe("false");
    const className = svg.getAttribute("class") ?? "";
    expect(className).toContain("h-32");
    expect(className).toContain("w-auto");
  });

  it("renders flat geometry only — no copy/image elements and no external references", () => {
    const { container } = render(<FirstRunFeedIllustration />);
    const svg = container.querySelector("svg")!;
    expect(svg.querySelector("text")).toBeNull();
    expect(svg.querySelector("image")).toBeNull();
    expect(svg.querySelector("[href]")).toBeNull();
    // The pinned-board motif: board + pinned tag + two empty tags (4 rects,
    // every one rx=2), the four corner dots + the accent pin dot (5 circles).
    const rects = svg.querySelectorAll("rect");
    expect(rects.length).toBe(4);
    for (const rect of rects) {
      expect(rect.getAttribute("rx")).toBe("2");
    }
    expect(svg.querySelectorAll("circle").length).toBe(5);
  });

  it("inks every stroked shape with the explicit 1.5 stroke weight", () => {
    const { container } = render(<FirstRunFeedIllustration />);
    const svg = container.querySelector("svg")!;
    const stroked = Array.from(
      svg.querySelectorAll("[class*='stroke-']"),
    ) as SVGElement[];
    expect(stroked.length).toBeGreaterThan(0);
    for (const element of stroked) {
      expect(element.getAttribute("stroke-width")).toBe("1.5");
    }
  });

  it("passes the source gates: zero color literals, no motion/blending tricks, one primary accent, motif shapes present", () => {
    const source = readSource();
    // Zero color literals (tokenHygiene's component scan, pinned locally).
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(source).not.toMatch(/oklch\(/);
    // Flat static geometry only — no motion, no blending tricks, no external
    // references, no copy/image elements in the source.
    expect(source).not.toMatch(/gradient/i);
    expect(source).not.toMatch(/<filter/);
    expect(source).not.toMatch(/animate-/);
    expect(source).not.toMatch(/href/);
    expect(source).not.toMatch(/<text[\s/>]/);
    expect(source).not.toMatch(/<image[\s/>]/);
    // Accent budget: the pin dot above the tag is the single accent.
    expect((source.match(/fill-primary/g) ?? []).length).toBeLessThanOrEqual(2);
    expect((source.match(/stroke-primary/g) ?? []).length).toBeLessThanOrEqual(
      2,
    );
    // The stamp/tag signature echo: at least one rx≈2 silhouette.
    expect(source).toMatch(/rx=(?:"2"|\{2\})/);
    // The committed motif shapes: board outline, pinned tag, pin dot, empty
    // tag outlines.
    expect(source).toMatch(/fill-secondary stroke-border/);
    expect(source).toMatch(/fill-card stroke-border/);
    expect(source).toMatch(/fill-primary/);
    expect(source).toMatch(/fill-background stroke-muted-foreground/);
  });
});
