import { describe, expect, it } from "vitest";
import { formatPrice, rupeesToPaise } from "./priceFormat";

// UI-SPEC price contract: ₹ + en-IN grouping, no decimals, 0 → "Free";
// rupeesToPaise backs the rupee-string params / form-submit boundary.

describe("formatPrice", () => {
  it("0 → Free", () => {
    expect(formatPrice(0)).toBe("Free");
  });

  it("150000 paise → ₹1,500", () => {
    expect(formatPrice(150000)).toBe("₹1,500");
  });

  it("12499900 paise → ₹1,24,999 (en-IN grouping)", () => {
    expect(formatPrice(12499900)).toBe("₹1,24,999");
  });
});

describe("rupeesToPaise", () => {
  it("149.5 → 14950", () => {
    expect(rupeesToPaise("149.5")).toBe(14950);
  });

  it("whole rupees stay integer paise", () => {
    expect(rupeesToPaise("200")).toBe(20000);
  });
});
