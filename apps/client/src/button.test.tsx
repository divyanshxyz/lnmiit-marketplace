import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Button } from "./button";

// The Button primitive motion pin (MOTION-06 re-pin proof, 20-01 Task 1 — the
// Wave 0 property-list pin from 20-VALIDATION.md). jsdom performs no layout —
// the class list IS the contract (the App.test.tsx house rule). The pin proves
// the re-pinned recipe SURVIVED (property list + token duration/ease + the
// focus/press classes intact — re-pin never neuter), not merely that the
// banned catch-all left. The not-contains assertion builds the banned literal
// with the same split-concatenation construction as motionHygiene.test.ts: a
// verbatim occurrence in this .tsx would self-trip the tree-wide census in the
// same verify chain.

afterEach(cleanup);

describe("Button (MOTION-06 re-pin — explicit property list)", () => {
  it("carries the token-bound explicit transition property list", () => {
    render(<Button>click</Button>);
    const el = screen.getByText("click");
    expect(el.className).toContain(
      "transition-[color,background-color,translate]",
    );
    expect(el.className).toContain("duration-(--motion-fast)");
    expect(el.className).toContain("ease-(--ease-standard)");
  });

  it("keeps the focus-visible ring and the active press recipe intact", () => {
    render(<Button>click</Button>);
    const el = screen.getByText("click");
    expect(el.className).toContain("focus-visible:border-ring");
    expect(el.className).toContain("focus-visible:ring-3");
    expect(el.className).toContain("focus-visible:ring-ring/50");
    expect(el.className).toContain("active:not-aria-[haspopup]:translate-y-px");
  });

  it("no longer carries the catch-all transition utility (split-built literal)", () => {
    render(<Button>click</Button>);
    const el = screen.getByText("click");
    // Same split construction as the motionHygiene gate — never verbatim here.
    const banned = ["transition", "-all"].join("");
    expect(el.className).not.toContain(banned);
  });
});
