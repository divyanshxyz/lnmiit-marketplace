import { onlineManager } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { OfflineBanner } from "./OfflineBanner";

// Class-pinning suite for the shell's offline strip (19-02 STATES-03,
// 19-UI-SPEC §Surface Contracts §1). jsdom performs no layout — the class
// list IS the contract (the App.test.tsx house rule). Pins: the role=status
// strip with the full warning-ink class contract, the aria-hidden WifiOff
// icon (lucide size-4), the exact banner copy (U+2019 apostrophe), the
// conditional-render house rule (null while online — fresh render), and the
// live flips (appears on setOnline(false) after mount, clears on
// setOnline(true) mid-test). The offline seam is onlineManager.setOnline —
// the same one-source seam the hook suite pins; hygiene resets with
// setOnline(true) in both beforeEach and afterEach so offline state never
// leaks across tests.

const BANNER_COPY = "You’re offline. Some things may be out of date.";

beforeEach(() => {
  onlineManager.setOnline(true);
});

afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
});

describe("OfflineBanner (the shell's offline strip)", () => {
  it("renders the role=status warning strip with the full class contract, WifiOff icon, and exact copy while offline", () => {
    onlineManager.setOnline(false);
    render(<OfflineBanner />);
    const strip = screen.getByRole("status");
    expect(strip.className).toContain("sticky");
    expect(strip.className).toContain("top-14");
    expect(strip.className).toContain("z-30");
    expect(strip.className).toContain("shrink-0");
    expect(strip.className).toContain("border-warning/30");
    expect(strip.className).toContain("bg-background");
    expect(strip.className).toContain("bg-warning/10");
    expect(strip.className).toContain("before:bg-warning/10");
    expect(strip.className).toContain("px-4");
    expect(strip.className).toContain("py-2");
    expect(strip.className).toContain("text-sm");
    expect(strip.className).toContain("text-warning");
    // The lucide WifiOff icon: aria-hidden decoration at the 16px idiom.
    const svg = strip.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    expect(svg?.getAttribute("class")).toContain("size-4");
    expect(screen.getByText(BANNER_COPY)).toBeTruthy();
  });

  it("renders null while online (fresh render — the conditional-render house rule)", () => {
    const { container } = render(<OfflineBanner />);
    expect(container.firstChild).toBeNull();
  });

  it("appears when the manager flips offline after mount", () => {
    const { container } = render(<OfflineBanner />);
    expect(container.firstChild).toBeNull();
    act(() => {
      onlineManager.setOnline(false);
    });
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.getByText(BANNER_COPY)).toBeTruthy();
  });

  it("clears when the manager flips back online mid-test", () => {
    onlineManager.setOnline(false);
    const { container } = render(<OfflineBanner />);
    expect(screen.getByRole("status")).toBeTruthy();
    act(() => {
      onlineManager.setOnline(true);
    });
    expect(container.firstChild).toBeNull();
  });
});
