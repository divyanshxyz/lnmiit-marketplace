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
  REDIS_URL: "rediss://default:fixture-token@redis.example.com:6379",
  UPSTASH_REDIS_REST_URL: "https://redis.example.com",
  UPSTASH_REDIS_REST_TOKEN: "fixture-rest-token",
  JWT_ACCESS_SECRET:
    "fixture-jwt-access-secret-0123456789abcdef0123456789abcdef0123456789abcdef",
  GMAIL_USER: "mailer@lnmiit.ac.in",
  GMAIL_APP_PASSWORD: "fixture-app-password",
  CLOUDINARY_CLOUD_NAME: "fixture-cloud",
  CLOUDINARY_API_KEY: "fixture-api-key",
  CLOUDINARY_API_SECRET: "fixture-api-secret",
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

  it('coerces PORT "3000" to number 3000 and applies the CLIENT_URL default', () => {
    const parsed = envSchema.safeParse(baseFixture);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.PORT).toBe(3000);
      expect(parsed.data.CLIENT_URL).toBe("http://localhost:5173");
    }
  });

  it("requires each CLOUDINARY_* key — boot would fail fast without any of them (LIST-01)", () => {
    for (const key of [
      "CLOUDINARY_CLOUD_NAME",
      "CLOUDINARY_API_KEY",
      "CLOUDINARY_API_SECRET",
    ] as const) {
      const missing = { ...baseFixture, [key]: undefined };
      expect(envSchema.safeParse(missing).success).toBe(false);
    }
  });

  it("defaults the two Phase 3 caps (LISTING_DAILY_CAP 10, UPLOAD_SIGN_DAILY_CAP 50)", () => {
    const parsed = envSchema.safeParse(baseFixture);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.LISTING_DAILY_CAP).toBe(10);
      expect(parsed.data.UPLOAD_SIGN_DAILY_CAP).toBe(50);
    }
  });
});
