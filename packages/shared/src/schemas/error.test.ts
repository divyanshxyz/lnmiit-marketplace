import { describe, expect, it } from "vitest";
import { errorResponseSchema } from "./error";
import { echoRequestSchema } from "./echo";

describe("errorResponseSchema", () => {
  it("accepts a payload with a known code", () => {
    const parsed = errorResponseSchema.parse({
      error: { code: "VALIDATION_ERROR", message: "x" },
    });
    expect(parsed.error.code).toBe("VALIDATION_ERROR");
    expect(parsed.error.message).toBe("x");
    expect(parsed.error.details).toBeUndefined();
  });

  it("accepts an optional details payload", () => {
    const parsed = errorResponseSchema.parse({
      error: { code: "INTERNAL", message: "boom", details: { hint: "later" } },
    });
    expect(parsed.error.details).toEqual({ hint: "later" });
  });

  it("rejects an unknown code string", () => {
    expect(() =>
      errorResponseSchema.parse({
        error: { code: "SOMETHING_ELSE", message: "x" },
      }),
    ).toThrow();
  });

  it("rejects a body missing the error wrapper", () => {
    expect(() =>
      errorResponseSchema.parse({ code: "INTERNAL", message: "x" }),
    ).toThrow();
    expect(() => errorResponseSchema.parse({})).toThrow();
  });
});

describe("echoRequestSchema", () => {
  it("accepts a 1-char message", () => {
    expect(echoRequestSchema.parse({ message: "a" })).toEqual({ message: "a" });
  });

  it("accepts a 280-char message", () => {
    const message = "x".repeat(280);
    expect(echoRequestSchema.parse({ message })).toEqual({ message });
  });

  it("rejects an empty message", () => {
    expect(() => echoRequestSchema.parse({ message: "" })).toThrow();
  });

  it("rejects a 281-char message", () => {
    expect(() =>
      echoRequestSchema.parse({ message: "x".repeat(281) }),
    ).toThrow();
  });

  it("rejects a non-string message", () => {
    expect(() => echoRequestSchema.parse({ message: 42 })).toThrow();
  });
});
