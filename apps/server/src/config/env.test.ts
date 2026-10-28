import { describe, expect, it } from "vitest";
import { envSchema } from "./env";

// Schema-level tests only — no process.exit here: importing env.ts evaluates the module,
// which is safe because vitest.setup.ts loaded the repo-root .env before this import.
const baseFixture = {
  NODE_ENV: "development",
  PORT: "3000",
  DATABASE_URL:
    "postgresql://user:password@project-pooler.region.aws.neon.tech/neondb?sslmode=require&connect_timeout=10",
  DIRECT_URL:
    "postgresql://user:password@project.region.aws.neon.tech/neondb?sslmode=require&connect_timeout=10",
};

describe("envSchema", () => {
  it("rejects an object missing DATABASE_URL", () => {
    const missing = { ...baseFixture, DATABASE_URL: undefined };
    expect(envSchema.safeParse(missing).success).toBe(false);
  });

  it("rejects a non-URL DATABASE_URL", () => {
    const bad = { ...baseFixture, DATABASE_URL: "not-a-url" };
    expect(envSchema.safeParse(bad).success).toBe(false);
  });

  it("coerces PORT \"3000\" to number 3000 and applies the CLIENT_URL default", () => {
    const parsed = envSchema.safeParse(baseFixture);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.PORT).toBe(3000);
      expect(parsed.data.CLIENT_URL).toBe("http://localhost:5173");
    }
  });
});
