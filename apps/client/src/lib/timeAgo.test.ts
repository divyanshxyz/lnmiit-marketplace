import { describe, expect, it } from "vitest";
import { timeAgo } from "./timeAgo";

// UI-SPEC time-ago ladder, pinned rung by rung with a fixed `now` (TZ-safe: the
// date-rung fixture sits at UTC noon, the same calendar date in any timezone).

const NOW = Date.UTC(2026, 7, 12, 12, 0, 0); // 2026-08-12 12:00 UTC

function secondsAgo(s: number): string {
  return new Date(NOW - s * 1000).toISOString();
}

describe("timeAgo (UI-SPEC ladder)", () => {
  it("59s → just now", () => {
    expect(timeAgo(secondsAgo(59), NOW)).toBe("just now");
  });

  it("60s → 1m ago", () => {
    expect(timeAgo(secondsAgo(60), NOW)).toBe("1m ago");
  });

  it("23h → 23h ago", () => {
    expect(timeAgo(secondsAgo(23 * 3600), NOW)).toBe("23h ago");
  });

  it("6d → 6d ago", () => {
    expect(timeAgo(secondsAgo(6 * 86400), NOW)).toBe("6d ago");
  });

  it("28d → 4w ago (w rung covers ≤ 4 weeks)", () => {
    expect(timeAgo(secondsAgo(28 * 86400), NOW)).toBe("4w ago");
  });

  it("29d → on {D MMM}", () => {
    expect(timeAgo(secondsAgo(29 * 86400), NOW)).toBe("on 14 Jul");
  });
});
