import { describe, expect, it, vi } from "vitest";
import { generateSlug, pickSlug } from "./listing.service";

// Unit tests for the slug ladder (plan Task 1): pickSlug takes the existence check as
// an injectable parameter, so the retry ladder is deterministic and testable WITHOUT
// P2002 mocking or a live DB. Importing the module is side-effect-safe: lib/prisma and
// the rateLimit seam construct clients lazily (no connection until first use), and
// these tests never call a prisma-touching path.

describe("generateSlug", () => {
  it("lowercases, slugifies non-alphanum runs, and appends exactly 8 hex chars", () => {
    expect(generateSlug("Mountain Bike XL!")).toMatch(
      /^mountain-bike-xl-[0-9a-f]{8}$/,
    );
    expect(generateSlug("  Spaced   &  Punctuated--Title  ")).toMatch(
      /^spaced-punctuated-title-[0-9a-f]{8}$/,
    );
  });

  it("caps the slugified base at 60 chars (suffix still appended)", () => {
    const slug = generateSlug("a".repeat(100));
    // base(60) + "-" + 8 hex = 69
    expect(slug).toHaveLength(69);
    expect(slug).toMatch(/^a{60}-[0-9a-f]{8}$/);
  });

  it("falls back to 'listing' when the title has no alphanumerics", () => {
    expect(generateSlug("!!! --- ???")).toMatch(/^listing-[0-9a-f]{8}$/);
  });
});

describe("pickSlug retry ladder (Pitfall 8)", () => {
  it("takes the first candidate when it does not exist", async () => {
    const existsFn = vi.fn().mockResolvedValue(false);
    const slug = await pickSlug("Some Title", existsFn);
    expect(existsFn).toHaveBeenCalledTimes(1);
    expect(slug).toMatch(/^some-title-[0-9a-f]{8}$/);
  });

  it("retries and returns the 3rd candidate when the first two exist", async () => {
    const existsFn = vi
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true)
      .mockResolvedValue(false);
    const slug = await pickSlug("Some Title", existsFn);
    expect(existsFn).toHaveBeenCalledTimes(3);
    expect(slug).toMatch(/^some-title-[0-9a-f]{8}$/);
  });

  it("throws AppError 409 CONFLICT when all three candidates exist", async () => {
    const existsFn = vi.fn().mockResolvedValue(true);
    await expect(pickSlug("Some Title", existsFn)).rejects.toMatchObject({
      status: 409,
      code: "CONFLICT",
    });
    expect(existsFn).toHaveBeenCalledTimes(3);
  });
});
