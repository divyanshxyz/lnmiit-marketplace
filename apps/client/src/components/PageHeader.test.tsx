import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PageHeader } from "./PageHeader";

// Class-pinning suite for the L2 masthead composition (10-UI-SPEC §Surface
// Contracts §6, PageHeader row). jsdom performs no layout — the class list IS
// the contract (the App.test.tsx house rule). Pins: the Fraunces 28px/600 h1
// (role level 1), the conditional meta line and actions slot (absent slots
// render no wrapper shell — the conditional-render house rule), the title-row
// geometry, and the data-slot="page-header" pinning seam.

afterEach(cleanup);

describe("PageHeader (10-UI-SPEC §6 masthead composition)", () => {
  it("renders the title as an h1 landmark with the Fraunces 28px/600 contract classes", () => {
    render(<PageHeader title="Marketplace" />);
    const h1 = screen.getByRole("heading", { level: 1, name: "Marketplace" });
    expect(h1.className).toContain("font-heading");
    expect(h1.className).toContain("text-[28px]");
    expect(h1.className).toContain("leading-[1.2]");
    expect(h1.className).toContain("font-semibold");
  });

  it("pins the data-slot seam, the header root geometry, and the title-row geometry", () => {
    const { container } = render(<PageHeader title="Marketplace" />);
    const header = container.querySelector(
      '[data-slot="page-header"]',
    ) as HTMLElement;
    expect(header).not.toBeNull();
    expect(header.className).toContain("flex");
    expect(header.className).toContain("flex-col");
    expect(header.className).toContain("gap-1");
    // The title row wraps the h1 and carries the justify-between geometry.
    const row = header.querySelector("h1")?.parentElement as HTMLElement;
    expect(row.className).toContain("flex");
    expect(row.className).toContain("flex-wrap");
    expect(row.className).toContain("items-end");
    expect(row.className).toContain("justify-between");
    expect(row.className).toContain("gap-4");
  });

  it("renders with title only: no meta line and no empty actions wrapper shell", () => {
    const { container } = render(<PageHeader title="Marketplace" />);
    // Conditional-render house rule: the title row holds ONLY the h1, and the
    // header has no meta element at all.
    const row = container.querySelector("h1")?.parentElement as HTMLElement;
    expect(row.children).toHaveLength(1);
    expect(container.querySelector("p")).toBeNull();
  });

  it("renders the meta line inside the header with the muted 14px classes when passed", () => {
    const { container } = render(
      <PageHeader
        title="Marketplace"
        meta="Listings from your hostel (BH2) appear first."
      />,
    );
    const meta = screen.getByText(
      "Listings from your hostel (BH2) appear first.",
    );
    expect(meta.className).toContain("text-sm");
    expect(meta.className).toContain("text-muted-foreground");
    // The meta line is a direct child of the header (a sibling of the title row).
    expect(meta.parentElement).toBe(
      container.querySelector('[data-slot="page-header"]'),
    );
  });

  it("renders the actions node in the title row beside the h1 when passed", () => {
    render(
      <PageHeader
        title="Marketplace"
        actions={<button type="button">Sell an item</button>}
      />,
    );
    const h1 = screen.getByRole("heading", { level: 1, name: "Marketplace" });
    const button = screen.getByRole("button", { name: "Sell an item" });
    // The actions node joins the SAME title row as the h1 (justify-between
    // pushes it right) — no extra wrapper shell of its own.
    expect(button.parentElement).toBe(h1.parentElement);
    expect(h1.parentElement?.children).toHaveLength(2);
  });
});
