import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EmptyState } from "./EmptyState";
import { ErrorState } from "./ErrorState";

// Class-pinning suite for the L2 empty composition (10-UI-SPEC §Surface
// Contracts §6, EmptyState row). jsdom performs no layout — the class list IS
// the contract (the App.test.tsx house rule). Pins: the h2 heading (page-scope
// emptiness never claims the h1), the muted max-w-sm body, the single
// conditional action (absent → no button shell), the centered geometry, and
// the data-slot="empty-state" seam — plus the distinctness check against
// ErrorState's own seam.

afterEach(cleanup);

describe("EmptyState (10-UI-SPEC §6 empty geometry)", () => {
  it("renders the heading as an h2 with the Fraunces 20px/600 contract classes", () => {
    render(
      <EmptyState heading="Nothing matches your filters" body="Try fewer." />,
    );
    const h2 = screen.getByRole("heading", {
      level: 2,
      name: "Nothing matches your filters",
    });
    expect(h2.className).toContain("font-heading");
    expect(h2.className).toContain("text-xl");
    expect(h2.className).toContain("font-semibold");
    // WR-02 (19 fix leg) + G-19-3: echo consumers interpolate untrusted
    // URL-carried text (the feed no-results q) — max-w-full caps h2 inside
    // flex-col items-center so break-words wraps long unbroken values instead
    // of forcing horizontal overflow.
    expect(h2.className).toContain("max-w-full");
    expect(h2.className).toContain("break-words");
  });

  it("pins the data-slot seam and the centered geometry classes", () => {
    const { container } = render(
      <EmptyState heading="No listings yet" body="Be the first." />,
    );
    const root = container.querySelector(
      '[data-slot="empty-state"]',
    ) as HTMLElement;
    expect(root).not.toBeNull();
    expect(root.className).toContain("flex");
    expect(root.className).toContain("flex-col");
    expect(root.className).toContain("items-center");
    expect(root.className).toContain("gap-3");
    expect(root.className).toContain("py-16");
    expect(root.className).toContain("text-center");
  });

  it("renders the body with the muted max-w-sm classes", () => {
    render(
      <EmptyState
        heading="No listings yet"
        body="The marketplace is just getting started."
      />,
    );
    const body = screen.getByText(
      "The marketplace is just getting started.",
    ) as HTMLElement;
    expect(body.tagName).toBe("P");
    expect(body.className).toContain("max-w-sm");
    expect(body.className).toContain("text-sm");
    expect(body.className).toContain("text-muted-foreground");
  });

  it("renders the action when passed and renders NO button shell when absent", () => {
    const { container } = render(
      <EmptyState
        heading="Nothing matches your filters"
        body="Try fewer filters or different keywords."
        action={<button type="button">Clear all filters</button>}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Clear all filters" }),
    ).not.toBeNull();
    // Exactly one action slot: the button is a direct child of the root.
    const root = container.querySelector(
      '[data-slot="empty-state"]',
    ) as HTMLElement;
    expect(
      screen.getByRole("button", { name: "Clear all filters" }).parentElement,
    ).toBe(root);
    // Conditional-render house rule: without an action there is no shell.
    // (A FRESH render — cleanup detaches the first container from the
    // document, so the absent-action assertion reads the new tree.)
    cleanup();
    const absent = render(
      <EmptyState
        heading="Nothing matches your filters"
        body="Try fewer filters or different keywords."
      />,
    );
    expect(absent.container.querySelector("button")).toBeNull();
  });

  it("keeps the state compositions distinct: empty-state and error-state data-slots differ", () => {
    const empty = render(<EmptyState heading="A" body="b" />);
    const error = render(<ErrorState heading="C" body="d" />);
    const emptySlot = empty.container
      .querySelector("[data-slot]")
      ?.getAttribute("data-slot");
    const errorSlot = error.container
      .querySelector("[data-slot]")
      ?.getAttribute("data-slot");
    expect(emptySlot).toBe("empty-state");
    expect(errorSlot).toBe("error-state");
    expect(emptySlot).not.toBe(errorSlot);
  });
});

// 19-04 STATES-05 additive pins: the ONE optional illustration slot. The
// geometry pins above are byte-identical — these cases only prove the new
// prop's conditional-render semantics (the same house rule as the action).
describe("EmptyState illustration slot (19-04 STATES-05)", () => {
  it("renders the illustration node as the first child above the heading", () => {
    const { container } = render(
      <EmptyState
        heading="No listings yet"
        body="Be the first."
        illustration={<svg data-testid="slot-illustration" />}
      />,
    );
    const root = container.querySelector(
      '[data-slot="empty-state"]',
    ) as HTMLElement;
    const illustration = container.querySelector(
      "[data-testid='slot-illustration']",
    ) as HTMLElement;
    expect(illustration).not.toBeNull();
    // First child under the frozen rhythm: nothing rides above it and the
    // h2 heading follows directly.
    expect(illustration.parentElement).toBe(root);
    expect(illustration.previousElementSibling).toBeNull();
    expect(illustration.nextElementSibling?.tagName).toBe("H2");
  });

  it("renders no illustration shell when the prop is absent (fresh render after cleanup)", () => {
    const absent = render(
      <EmptyState heading="No listings yet" body="Be the first." />,
    );
    const root = absent.container.querySelector(
      '[data-slot="empty-state"]',
    ) as HTMLElement;
    // Conditional-render house rule: with no illustration (and no action)
    // the h2 heading IS the first child — no wrapper, no extra shell.
    expect(root.firstElementChild?.tagName).toBe("H2");
  });
});
