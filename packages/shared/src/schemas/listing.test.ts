import { describe, expect, it } from "vitest";
import {
  CATEGORY_LABELS,
  CONDITION_LABELS,
  categoryEnum,
  conditionEnum,
  cursorSchema,
  feedQuerySchema,
  feedResponseSchema,
  hostelEnum,
  listingCardSchema,
  listingCreateSchema,
} from "./listing";

const validFixture = {
  title: "Mountain cycle",
  description: "Barely used, one academic year old.",
  category: "CYCLES",
  price: 150_000, // ₹1500.00 in integer paise
  condition: "GOOD",
  negotiable: true,
  hostel: "BH1",
  imagePublicIds: ["listings/abc123"],
};

describe("categoryEnum", () => {
  it("accepts all 9 UI-SPEC taxonomy keys (closed set)", () => {
    for (const value of [
      "CYCLES",
      "TEXTBOOKS",
      "ROOM_ESSENTIALS",
      "COOLERS_FANS",
      "ELECTRONICS",
      "LAB_GEAR",
      "SPORTS",
      "TICKETS_EVENTS",
      "MISC",
    ]) {
      expect(categoryEnum.parse(value)).toBe(value);
    }
  });

  it("rejects FOOD (not in the taxonomy)", () => {
    expect(() => categoryEnum.parse("FOOD")).toThrow();
  });

  it("rejects lowercase 'cycles' (enum values are exact)", () => {
    expect(() => categoryEnum.parse("cycles")).toThrow();
  });
});

describe("conditionEnum and hostelEnum", () => {
  it("rejects BRAND_NEW (outside the closed condition set)", () => {
    expect(() => conditionEnum.parse("BRAND_NEW")).toThrow();
  });

  it("rejects BH5 (outside the closed hostel set)", () => {
    expect(() => hostelEnum.parse("BH5")).toThrow();
  });
});

describe("label maps", () => {
  it("CATEGORY_LABELS carries all 9 keys and maps MISC to 'Other'", () => {
    expect(Object.keys(CATEGORY_LABELS).sort()).toEqual(
      [...categoryEnum.options].sort(),
    );
    expect(CATEGORY_LABELS.MISC).toBe("Other");
  });

  it("CONDITION_LABELS maps all 4 keys", () => {
    expect(Object.keys(CONDITION_LABELS).sort()).toEqual(
      [...conditionEnum.options].sort(),
    );
    expect(CONDITION_LABELS.LIKE_NEW).toBe("Like New");
  });
});

describe("listingCreateSchema", () => {
  it("accepts a full valid fixture", () => {
    const parsed = listingCreateSchema.parse(validFixture);
    expect(parsed.price).toBe(150_000);
    expect(parsed.negotiable).toBe(true);
  });

  it("defaults negotiable to false when absent", () => {
    const fixtureWithoutNegotiable = {
      title: validFixture.title,
      description: validFixture.description,
      category: validFixture.category,
      price: validFixture.price,
      condition: validFixture.condition,
      hostel: validFixture.hostel,
      imagePublicIds: validFixture.imagePublicIds,
    };
    expect(listingCreateSchema.parse(fixtureWithoutNegotiable).negotiable).toBe(
      false,
    );
  });

  it("rejects an 81-char title and accepts exactly 80", () => {
    expect(() =>
      listingCreateSchema.parse({ ...validFixture, title: "a".repeat(81) }),
    ).toThrow();
    expect(
      listingCreateSchema.parse({ ...validFixture, title: "a".repeat(80) })
        .title,
    ).toHaveLength(80);
  });

  it("rejects a price of -1 and 999_999_901; accepts 0 and 999_999_900", () => {
    expect(() =>
      listingCreateSchema.parse({ ...validFixture, price: -1 }),
    ).toThrow();
    expect(() =>
      listingCreateSchema.parse({ ...validFixture, price: 999_999_901 }),
    ).toThrow();
    expect(listingCreateSchema.parse({ ...validFixture, price: 0 }).price).toBe(
      0,
    );
    expect(
      listingCreateSchema.parse({ ...validFixture, price: 999_999_900 }).price,
    ).toBe(999_999_900);
  });

  it("rejects a non-integer price (paise are integers — never float)", () => {
    expect(() =>
      listingCreateSchema.parse({ ...validFixture, price: 150.5 }),
    ).toThrow();
  });

  it("rejects a publicId outside the signed listings/ scope", () => {
    expect(() =>
      listingCreateSchema.parse({
        ...validFixture,
        imagePublicIds: ["uploads/abc"],
      }),
    ).toThrow();
  });

  it("rejects a publicId with an illegal character", () => {
    expect(() =>
      listingCreateSchema.parse({
        ...validFixture,
        imagePublicIds: ["listings/a b"],
      }),
    ).toThrow();
  });

  it("rejects imagePublicIds of length 0 and 9; accepts 8", () => {
    expect(() =>
      listingCreateSchema.parse({ ...validFixture, imagePublicIds: [] }),
    ).toThrow();
    expect(() =>
      listingCreateSchema.parse({
        ...validFixture,
        imagePublicIds: Array.from({ length: 9 }, (_, i) => `listings/img${i}`),
      }),
    ).toThrow();
    expect(
      listingCreateSchema.parse({
        ...validFixture,
        imagePublicIds: Array.from({ length: 8 }, (_, i) => `listings/img${i}`),
      }).imagePublicIds,
    ).toHaveLength(8);
  });
});

describe("feedQuerySchema", () => {
  it("coerces min='200' from the query string to the number 200", () => {
    const parsed = feedQuerySchema.parse({ min: "200", max: "500" });
    expect(parsed.min).toBe(200);
    expect(parsed.max).toBe(500);
  });

  it("accepts an empty query object (anonymous browse, no filters)", () => {
    expect(feedQuerySchema.parse({})).toEqual({});
  });

  it("trims q", () => {
    expect(feedQuerySchema.parse({ q: "  cycle  " }).q).toBe("cycle");
  });

  it("rejects a 101-char q", () => {
    expect(() => feedQuerySchema.parse({ q: "a".repeat(101) })).toThrow();
  });
});

describe("cursorSchema", () => {
  it("decodes a valid base64url token into its payload", () => {
    const token = Buffer.from(
      JSON.stringify({ c: "2026-10-30T10:00:00.000Z", id: "abc", h: 1 }),
    ).toString("base64url");
    const payload = cursorSchema.parse(token);
    expect(payload).toEqual({ c: "2026-10-30T10:00:00.000Z", id: "abc", h: 1 });
  });

  it("rejects garbage instead of silently treating it as page 1", () => {
    expect(() => cursorSchema.parse("garbage")).toThrow();
  });

  it("rejects base64 JSON with the wrong shape", () => {
    const token = Buffer.from(JSON.stringify({ nope: true })).toString(
      "base64url",
    );
    expect(() => cursorSchema.parse(token)).toThrow();
  });

  it("decodes a ranked-search token { r, id } (03-03)", () => {
    const token = Buffer.from(
      JSON.stringify({ r: 0.06079771, id: "xyz" }),
    ).toString("base64url");
    expect(cursorSchema.parse(token)).toEqual({ r: 0.06079771, id: "xyz" });
  });

  it("rejects a browse-shaped token missing the hostel flag", () => {
    const token = Buffer.from(
      JSON.stringify({ c: "2026-10-30T10:00:00.000Z", id: "abc" }),
    ).toString("base64url");
    expect(() => cursorSchema.parse(token)).toThrow();
  });
});

describe("listingCardSchema imageCount (UI-01, 10-UI-SPEC wire extension)", () => {
  // The same minimal card fixture the feedResponseSchema describe parses — the
  // stale-payload zero-churn proof rides it (10-UI-SPEC: absent → the chip simply
  // never renders).
  const cardFixture = {
    slug: "mountain-cycle-abc12345",
    title: "Mountain cycle",
    price: 150_000,
    condition: "GOOD",
    negotiable: true,
    hostel: "BH1",
    coverPublicId: null,
    createdAt: "2026-10-30T10:00:00.000Z",
  };

  it("parses a stale payload with the field absent (additive, zero churn)", () => {
    const card = listingCardSchema.parse(cardFixture);
    expect(card.imageCount).toBeUndefined();
  });

  it("accepts imageCount 1 and 3 (the server-derived projection values)", () => {
    expect(
      listingCardSchema.parse({ ...cardFixture, imageCount: 1 }).imageCount,
    ).toBe(1);
    expect(
      listingCardSchema.parse({ ...cardFixture, imageCount: 3 }).imageCount,
    ).toBe(3);
  });

  it("rejects 0, -1, and 2.5 (int + min(1) — absent when there are no images, never zero)", () => {
    expect(() =>
      listingCardSchema.parse({ ...cardFixture, imageCount: 0 }),
    ).toThrow();
    expect(() =>
      listingCardSchema.parse({ ...cardFixture, imageCount: -1 }),
    ).toThrow();
    expect(() =>
      listingCardSchema.parse({ ...cardFixture, imageCount: 2.5 }),
    ).toThrow();
  });
});

describe("feedResponseSchema", () => {
  it("parses a minimal feed body with a nullable nextCursor", () => {
    const card = listingCardSchema.parse({
      slug: "mountain-cycle-abc12345",
      title: "Mountain cycle",
      price: 150_000,
      condition: "GOOD",
      negotiable: true,
      hostel: "BH1",
      coverPublicId: null,
      createdAt: "2026-10-30T10:00:00.000Z",
    });
    const feed = feedResponseSchema.parse({ items: [card], nextCursor: null });
    expect(feed.items).toHaveLength(1);
    expect(feed.nextCursor).toBeNull();
  });
});
