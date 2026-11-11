import { describe, expect, it } from "vitest";
import { profileUpdateSchema } from "./profile";

const validFixture = {
  displayName: "Student",
  hostel: "BH1",
  batch: 2023,
};

describe("profileUpdateSchema", () => {
  it("accepts a full valid fixture", () => {
    const parsed = profileUpdateSchema.parse(validFixture);
    expect(parsed.displayName).toBe("Student");
    expect(parsed.batch).toBe(2023);
  });

  it("trims displayName whitespace", () => {
    expect(
      profileUpdateSchema.parse({ ...validFixture, displayName: "  Student  " })
        .displayName,
    ).toBe("Student");
  });

  it("rejects an empty displayName", () => {
    expect(() =>
      profileUpdateSchema.parse({ ...validFixture, displayName: "" }),
    ).toThrow();
  });

  it("rejects a 41-char displayName", () => {
    expect(() =>
      profileUpdateSchema.parse({
        ...validFixture,
        displayName: "a".repeat(41),
      }),
    ).toThrow();
  });

  it("rejects hostel BH5 (outside the closed enum)", () => {
    expect(() =>
      profileUpdateSchema.parse({ ...validFixture, hostel: "BH5" }),
    ).toThrow();
  });

  it("rejects batch 2022 (before the entry-year floor)", () => {
    expect(() =>
      profileUpdateSchema.parse({ ...validFixture, batch: 2022 }),
    ).toThrow();
  });

  it("accepts batch 2027 (the D-10 widened ceiling) and round-trips it", () => {
    const parsed = profileUpdateSchema.parse({ ...validFixture, batch: 2027 });
    expect(parsed.batch).toBe(2027);
  });

  it("rejects batch 2028 (above the D-10 widened ceiling)", () => {
    expect(() =>
      profileUpdateSchema.parse({ ...validFixture, batch: 2028 }),
    ).toThrow();
  });

  it("rejects a non-integer batch", () => {
    expect(() =>
      profileUpdateSchema.parse({ ...validFixture, batch: 2024.5 }),
    ).toThrow();
  });
});
