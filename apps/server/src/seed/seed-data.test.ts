import { describe, expect, it } from "vitest";
import {
  CAMPUS_DOMAIN,
  categoryEnum,
  conditionEnum,
  hostelEnum,
  requestOtpSchema,
} from "@lnm/shared";
import { SEED_USERS } from "../../prisma/seed/users";
import { SEED_LISTINGS } from "../../prisma/seed/listings";

// Seed-data bounds suite (07-02 Task 3, SP-8): pins EVERY seed row inside the shared
// create-contract. packages/shared is the SOLE owner of the category/condition/hostel/
// status value sets and the price bounds — every value-set assertion here PARSES against
// the shared schemas rather than re-typing them, so the seed and the contract can never
// drift apart. The un-loggability invariant (T-07-04 / D-09) is pinned in BOTH
// directions against the shared campus gate's CAMPUS_DOMAIN literal.
//
// Lives under src/ (not beside the data files) because the server vitest project's
// include is src/**/*.test.ts (vitest.config.ts).

const SLUG_PATTERN = /^[a-z0-9-]+-[0-9a-f]{8}$/;
const PRICE_MAX = 999_999_900; // the shared create-contract's integer-paise ceiling
const SEEDED_STATUSES = ["AVAILABLE", "RESERVED", "SOLD"] as const;

describe("SEED_USERS (D-09 fixture sellers)", () => {
  it("has exactly 9 entries — the phase-wide fixture-seller count (07-05 Task 1's live-DB gate asserts the same number; the user's real account joins via 07-05 Task 3, never this file)", () => {
    expect(SEED_USERS).toHaveLength(9);
  });

  it("emails are unique", () => {
    const emails = SEED_USERS.map((user) => user.email);
    expect(new Set(emails).size).toBe(SEED_USERS.length);
  });

  it("every email ends with .invalid AND none ends with the campus-domain suffix — pinned BOTH directions against the shared gate's CAMPUS_DOMAIN literal (T-07-04)", () => {
    for (const user of SEED_USERS) {
      expect(user.email.endsWith(".invalid")).toBe(true);
      expect(user.email.endsWith(CAMPUS_DOMAIN)).toBe(false);
    }
  });

  it("every email is rejected by the shared campus gate (requestOtpSchema) — un-loggable before any OTP send, cooldown, or mail work", () => {
    for (const user of SEED_USERS) {
      expect(requestOtpSchema.safeParse({ email: user.email }).success).toBe(
        false,
      );
    }
  });

  it("every hostel parses against the shared hostelEnum and at least three distinct values appear (D-09 identity variety)", () => {
    expect(SEED_USERS.length).toBeGreaterThan(0);
    for (const user of SEED_USERS) {
      expect(hostelEnum.safeParse(user.hostel).success).toBe(true);
    }
    expect(
      new Set(SEED_USERS.map((user) => user.hostel)).size,
    ).toBeGreaterThanOrEqual(3);
  });
});

describe("SEED_LISTINGS (SC-3 catalog)", () => {
  it("has between 30 and 50 entries (SC-3 review window)", () => {
    expect(SEED_LISTINGS.length).toBeGreaterThanOrEqual(30);
    expect(SEED_LISTINGS.length).toBeLessThanOrEqual(50);
  });

  it("every title is 1-80 chars and every description is 1-2000 chars (the shared create-contract bounds)", () => {
    for (const listing of SEED_LISTINGS) {
      expect(listing.title.length).toBeGreaterThanOrEqual(1);
      expect(listing.title.length).toBeLessThanOrEqual(80);
      expect(listing.title.trim().length).toBeGreaterThanOrEqual(1);
      expect(listing.description.length).toBeGreaterThanOrEqual(1);
      expect(listing.description.length).toBeLessThanOrEqual(2000);
      expect(listing.description.trim().length).toBeGreaterThanOrEqual(1);
    }
  });

  it("every price is an integer within 0..999999900 paise (integer paise — never float; the ceiling is the shared create-contract's)", () => {
    for (const listing of SEED_LISTINGS) {
      expect(Number.isInteger(listing.price)).toBe(true);
      expect(listing.price).toBeGreaterThanOrEqual(0);
      expect(listing.price).toBeLessThanOrEqual(PRICE_MAX);
    }
  });

  it("at least one listing is priced 0 — the ₹0 row renders as Free (D-10)", () => {
    expect(SEED_LISTINGS.some((listing) => listing.price === 0)).toBe(true);
  });

  it("every category, condition, and hostel parses against the corresponding shared value-set schema — the shared package is the SOLE owner (SP-8)", () => {
    for (const listing of SEED_LISTINGS) {
      expect(categoryEnum.safeParse(listing.category).success).toBe(true);
      expect(conditionEnum.safeParse(listing.condition).success).toBe(true);
      expect(hostelEnum.safeParse(listing.hostel).success).toBe(true);
    }
  });

  it("every status is one of AVAILABLE, RESERVED, SOLD — NO ARCHIVED rows (D-11: an ARCHIVED row is invisible in the anonymous feed)", () => {
    for (const listing of SEED_LISTINGS) {
      expect(SEEDED_STATUSES).toContain(listing.status);
    }
  });

  it("every photoFiles array has 1-8 entries (the shared create-contract's image bounds)", () => {
    for (const listing of SEED_LISTINGS) {
      expect(listing.photoFiles.length).toBeGreaterThanOrEqual(1);
      expect(listing.photoFiles.length).toBeLessThanOrEqual(8);
    }
  });

  it("every slug matches /^[a-z0-9-]+-[0-9a-f]{8}$/ and is globally unique — the deterministic idempotency key", () => {
    const slugs = SEED_LISTINGS.map((listing) => listing.slug);
    for (const slug of slugs) {
      expect(slug).toMatch(SLUG_PATTERN);
    }
    expect(new Set(slugs).size).toBe(SEED_LISTINGS.length);
  });

  it("every sellerEmail resolves to a SEED_USERS entry", () => {
    const emails = new Set(SEED_USERS.map((user) => user.email));
    for (const listing of SEED_LISTINGS) {
      expect(emails.has(listing.sellerEmail)).toBe(true);
    }
  });

  it("each of the nine category values appears at least once (D-10 draft across the full taxonomy)", () => {
    const seen = new Set(SEED_LISTINGS.map((listing) => listing.category));
    for (const category of categoryEnum.options) {
      expect(seen.has(category)).toBe(true);
    }
  });

  it("at least three distinct hostel values appear across listings (D-09 identity variety)", () => {
    expect(
      new Set(SEED_LISTINGS.map((listing) => listing.hostel)).size,
    ).toBeGreaterThanOrEqual(3);
  });

  it("sprinkle (D-11): at least one RESERVED, at least one SOLD, and AVAILABLE exceeds 60 percent of the total", () => {
    const byStatus = (status: string) =>
      SEED_LISTINGS.filter((listing) => listing.status === status).length;
    expect(byStatus("RESERVED")).toBeGreaterThanOrEqual(1);
    expect(byStatus("SOLD")).toBeGreaterThanOrEqual(1);
    expect(byStatus("AVAILABLE") / SEED_LISTINGS.length).toBeGreaterThan(0.6);
  });
});
