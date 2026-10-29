import type { z } from "zod";
import { describe, expect, it } from "vitest";

import { envSchema } from "../../config/env";
import { resolveMailer } from "./mailer";

// Fixture env objects — only the fields resolveMailer reads. Cast keeps the fixture
// minimal without constructing a full parsed env (never live SMTP in tests: the
// assertions are on the returned object's observable shape, not on sends).
type Env = z.infer<typeof envSchema>;
const fixture = (over: Partial<Env>): Env =>
  ({
    NODE_ENV: "development",
    GMAIL_USER: undefined,
    GMAIL_APP_PASSWORD: undefined,
    MAIL_FROM: "LNMIIT Marketplace",
    ...over,
  }) as Env;

const CREDS = {
  GMAIL_USER: "marketplace.lnmiit@gmail.com",
  GMAIL_APP_PASSWORD: "x".repeat(16),
};

// Observable shape: the gmail transport exposes the boot-time verify() hook; the
// console transport does not. That distinction needs no live connection.
const isGmail = (m: { verify?: unknown }): boolean =>
  typeof m.verify === "function";

describe("resolveMailer (D-02 resolution rule)", () => {
  it("development without credentials -> console transport", () => {
    const mailer = resolveMailer(fixture({ NODE_ENV: "development" }));
    expect(isGmail(mailer)).toBe(false);
  });

  it("development with credentials -> gmail transport", () => {
    const mailer = resolveMailer(
      fixture({ NODE_ENV: "development", ...CREDS }),
    );
    expect(isGmail(mailer)).toBe(true);
  });

  it("production with credentials -> gmail transport", () => {
    const mailer = resolveMailer(fixture({ NODE_ENV: "production", ...CREDS }));
    expect(isGmail(mailer)).toBe(true);
  });

  it("production without credentials -> throws (the console transport can never run in production)", () => {
    // This plan's prohibition, enforced mechanically: production must fail fast at
    // boot rather than silently print OTPs to a server terminal.
    expect(() => resolveMailer(fixture({ NODE_ENV: "production" }))).toThrow(
      /refusing to boot with the console transport/,
    );
  });
});
