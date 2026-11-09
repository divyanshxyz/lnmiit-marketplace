import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EmptyState } from "./EmptyState";
import { ErrorState } from "./ErrorState";

// Class-pinning suite for the L2 error composition (10-UI-SPEC §Surface
// Contracts §6, ErrorState row). Same geometry as EmptyState under its own
// data-slot="error-state" seam, for PAGE-scope failures only (Alert stays the
// row/panel surface). Pins: the plain-cause h2 heading, the muted max-w-sm
// body, the ONE "Try again" action (absent → no button shell), and the
// distinct-seam check against EmptyState.

afterEach(cleanup);

describe("ErrorState (10-UI-SPEC §6 page-scope error geometry)", () => {
  it("renders the plain-cause heading as an h2 with the Fraunces 20px/600 classes", () => {
    render(
      <ErrorState
        heading="Can't reach the marketplace"
        body="Check your connection and try again."
      />,
    );
    const h2 = screen.getByRole("heading", {
      level: 2,
      name: "Can't reach the marketplace",
    });
    expect(h2.className).toContain("font-heading");
    expect(h2.className).toContain("text-xl");
    expect(h2.className).toContain("font-semibold");
  });

  it("pins the data-slot seam and the identical centered geometry", () => {
    const { container } = render(
      <ErrorState
        heading="Can't reach the marketplace"
        body="Check your connection and try again."
      />,
    );
    const root = container.querySelector(
      '[data-slot="error-state"]',
    ) as HTMLElement;
    expect(root).not.toBeNull();
    expect(root.className).toContain("flex");
    expect(root.className).toContain("flex-col");
    expect(root.className).toContain("items-center");
    expect(root.className).toContain("gap-3");
    expect(root.className).toContain("py-16");
    expect(root.className).toContain("text-center");
    // Identical geometry to EmptyState — only the data-slot string differs.
    expect(root.getAttribute("data-slot")).toBe("error-state");
    expect(root.getAttribute("data-slot")).not.toBe("empty-state");
  });

  it("renders the body with the muted max-w-sm classes", () => {
    render(
      <ErrorState
        heading="Can't reach the marketplace"
        body="Check your connection and try again."
      />,
    );
    const body = screen.getByText(
      "Check your connection and try again.",
    ) as HTMLElement;
    expect(body.tagName).toBe("P");
    expect(body.className).toContain("max-w-sm");
    expect(body.className).toContain("text-sm");
    expect(body.className).toContain("text-muted-foreground");
  });

  it("renders the one recovery action when passed and renders NO button shell when absent", () => {
    const { container } = render(
      <ErrorState
        heading="Can't reach the marketplace"
        body="Check your connection and try again."
        action={<button type="button">Try again</button>}
      />,
    );
    const retry = screen.getByRole("button", { name: "Try again" });
    const root = container.querySelector(
      '[data-slot="error-state"]',
    ) as HTMLElement;
    expect(retry.parentElement).toBe(root);
    // Conditional-render symmetry with EmptyState: absent action, no shell.
    // (A FRESH render — cleanup detaches the first container from the
    // document, so the absent-action assertion reads the new tree.)
    cleanup();
    const absent = render(
      <ErrorState
        heading="Can't reach the marketplace"
        body="Check your connection and try again."
      />,
    );
    expect(absent.container.querySelector("button")).toBeNull();
  });

  it("keeps the state compositions distinct: error-state and empty-state data-slots differ", () => {
    const error = render(
      <ErrorState
        heading="Can't reach the marketplace"
        body="Check your connection and try again."
      />,
    );
    const empty = render(
      <EmptyState heading="No listings yet" body="Be the first." />,
    );
    const errorSlot = error.container
      .querySelector("[data-slot]")
      ?.getAttribute("data-slot");
    const emptySlot = empty.container
      .querySelector("[data-slot]")
      ?.getAttribute("data-slot");
    expect(errorSlot).toBe("error-state");
    expect(emptySlot).toBe("empty-state");
    expect(errorSlot).not.toBe(emptySlot);
  });
});
