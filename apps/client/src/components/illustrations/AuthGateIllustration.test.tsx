/// <reference types="node" />
// ^ REQUIRED: client tsconfig pins "types": ["vite/client"], so node:fs types
//   do not load ambiently (the tokenHygiene.test.ts precedent — TS2591
//   without this line). Triple-slash loads the hoisted @types/node for THIS
//   file only; the app's global scope stays browser-only.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AuthGateIllustration } from "./AuthGateIllustration";

// SVG contract suite for STATES-05 illustration 2 of 3 — the auth-gate
// campus tag (19-UI-SPEC §The Illustration System). jsdom performs no layout
// — the class list IS the contract (the App.test.tsx house rule). Pins: the
// single svg root, the "0 0 120 96" viewBox, the aria-hidden + non-focusable
// decoration pair, the mb-4 h-24 w-auto class (the §6 CardHeader mount
// spacing rides the component — the mount site adds nothing), flat geometry
// only, the explicit 1.5 stroke weight on every stroked shape, and the
// SOURCE-level gates: zero color literals, zero motion/blending tricks, one
// primary accent, and the rx≈2 tag silhouettes.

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
      "AuthGateIllustration.tsx",
    ),
    join(
      process.cwd(),
      "src",
      "components",
      "illustrations",
      "AuthGateIllustration.tsx",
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
    `Could not locate AuthGateIllustration.tsx from cwd ${process.cwd()}`,
  );
}

describe("AuthGateIllustration SVG contract (19-04 STATES-05)", () => {
  it("renders exactly one svg root with the contract attributes and mount classes", () => {
    const { container } = render(<AuthGateIllustration />);
    const svgs = container.querySelectorAll("svg");
    expect(svgs).toHaveLength(1);
    const svg = svgs[0]!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 120 96");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("focusable")).toBe("false");
    const className = svg.getAttribute("class") ?? "";
    // mb-4 carries the §6 CardHeader mount spacing; h-24 the render height.
    expect(className).toContain("mb-4");
    expect(className).toContain("h-24");
    expect(className).toContain("w-auto");
  });

  it("renders flat geometry only — no copy/image elements and no external references", () => {
    const { container } = render(<AuthGateIllustration />);
    const svg = container.querySelector("svg")!;
    expect(svg.querySelector("text")).toBeNull();
    expect(svg.querySelector("image")).toBeNull();
    expect(svg.querySelector("[href]")).toBeNull();
    // The campus-tag motif: the rx≈2 tag body plus the two line bars and the
    // stamp mark (≥4 rects), and the punched pin-hole circle.
    expect(svg.querySelectorAll("rect").length).toBeGreaterThanOrEqual(4);
    expect(svg.querySelector("circle")).not.toBeNull();
    expect(svg.querySelector('[rx="2"]')).not.toBeNull();
  });

  it("inks every stroked shape with the explicit 1.5 stroke weight", () => {
    const { container } = render(<AuthGateIllustration />);
    const svg = container.querySelector("svg")!;
    const stroked = Array.from(
      svg.querySelectorAll("[class*='stroke-']"),
    ) as SVGElement[];
    expect(stroked.length).toBeGreaterThan(0);
    for (const element of stroked) {
      expect(element.getAttribute("stroke-width")).toBe("1.5");
    }
  });

  it("passes the source gates: zero color literals, no motion/blending tricks, one primary accent, rx≈2 silhouettes", () => {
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
    // Accent budget: the stamp mark is the composition's single accent.
    expect((source.match(/fill-primary/g) ?? []).length).toBeLessThanOrEqual(2);
    expect((source.match(/stroke-primary/g) ?? []).length).toBeLessThanOrEqual(
      2,
    );
    // The stamp/tag signature echo: at least one rx≈2 silhouette.
    expect(source).toMatch(/rx=(?:"2"|\{2\})/);
  });
});
