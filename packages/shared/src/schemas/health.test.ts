import { describe, expect, it } from "vitest";
import { healthResponseSchema } from "./health";

const validFixture = {
  ok: true,
  service: "@lnm/server",
  nodeEnv: "development",
  port: 3000,
  dbConnected: true,
  time: new Date("2026-10-28T12:00:00.000Z").toISOString(),
};

describe("healthResponseSchema", () => {
  it("accepts a full valid fixture", () => {
    const parsed = healthResponseSchema.parse(validFixture);
    expect(parsed.ok).toBe(true);
    expect(parsed.service).toBe("@lnm/server");
    expect(parsed.port).toBe(3000);
  });

  it("rejects a fixture missing ok", () => {
    expect(() =>
      healthResponseSchema.parse({ ...validFixture, ok: undefined }),
    ).toThrow();
  });

  it("rejects a fixture where port is a string", () => {
    expect(() =>
      healthResponseSchema.parse({ ...validFixture, port: "3000" }),
    ).toThrow();
  });
});
