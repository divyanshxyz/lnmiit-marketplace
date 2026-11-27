import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { Logo } from "./Logo";

afterEach(cleanup);

describe("Logo component", () => {
  // 21-01 LAND-07 re-pin: the shell brand anchor lands members on their home
  // feed at /browse (the landing's own self-linking wordmark passes the root
  // path from plan 03).
  it("renders the root anchor with data-slot='brand-logo', linking to the feed '/browse'", () => {
    render(
      <MemoryRouter>
        <Logo />
      </MemoryRouter>,
    );

    const link = screen.getByRole("link", { name: "LNMIIT Marketplace home" });
    expect(link).not.toBeNull();
    expect(link.getAttribute("href")).toBe("/browse");
    expect(link.getAttribute("data-slot")).toBe("brand-logo");
    expect(link.className).toContain("min-w-0");
    expect(link.className).toContain("truncate");
  });

  it("renders the custom SVG logo mark inside data-slot='logo-mark'", () => {
    const { container } = render(
      <MemoryRouter>
        <Logo />
      </MemoryRouter>,
    );

    const mark = container.querySelector('[data-slot="logo-mark"]');
    expect(mark).not.toBeNull();
    expect(mark?.className).toContain("bg-primary");
    expect(mark?.className).toContain("text-primary-foreground");

    const svg = mark?.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg?.querySelectorAll("path").length).toBe(3);

    // 20-01 Task 2 (MOTION-01): the mark rides the motion token — duration-150
    // is retired for duration-(--motion-fast); scale behavior unchanged.
    expect(mark?.className).toContain("duration-(--motion-fast)");
    expect(mark?.className).not.toContain("duration-150");
  });

  it("renders the brand name with font-heading and truncate classes", () => {
    render(
      <MemoryRouter>
        <Logo />
      </MemoryRouter>,
    );

    const text = screen.getByText("LNMIIT Marketplace");
    expect(text).not.toBeNull();
    expect(text.className).toContain("font-heading");
    expect(text.className).toContain("font-semibold");
    expect(text.className).toContain("truncate");
  });

  it("allows hiding the text label when showLabel is false", () => {
    render(
      <MemoryRouter>
        <Logo showLabel={false} />
      </MemoryRouter>,
    );

    expect(screen.queryByText("LNMIIT Marketplace")).toBeNull();
    // Accessible name from aria-label still exists on the link
    expect(
      screen.getByRole("link", { name: "LNMIIT Marketplace home" }),
    ).not.toBeNull();
  });
});
