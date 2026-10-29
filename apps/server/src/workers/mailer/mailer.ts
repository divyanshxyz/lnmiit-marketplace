import type { z } from "zod";

import { envSchema } from "../../config/env";

import { createConsoleMailer } from "./console.mailer";

// The Mailer port (D-01/D-02 seam): every transactional email in the product's lifetime
// goes through this interface, so swapping the Gmail transport for Resend later is a
// config change inside one module — never a rewrite of call sites.
export interface Mailer {
  send(msg: {
    to: string;
    subject: string;
    text: string;
    html: string;
  }): Promise<void>;
  // Boot-time connection check (gmail transport only): surfaces EAUTH/ECONNREFUSED in
  // seconds at worker startup instead of at the first OTP send.
  verify?(): Promise<void>;
}

type Env = z.infer<typeof envSchema>;

// D-02 resolution rule, verbatim:
//   production -> gmail (fail-fast at boot if creds missing — NEVER console in production);
//   gmail creds present -> gmail;
//   else -> console.
export function resolveMailer(env: Env): Mailer {
  if (env.NODE_ENV === "production") {
    if (!env.GMAIL_USER || !env.GMAIL_APP_PASSWORD) {
      // T-02-04 / plan prohibition: the console transport can never run in production.
      throw new Error(
        "MAIL: production requires GMAIL_USER and GMAIL_APP_PASSWORD — refusing to boot with the console transport",
      );
    }
    return createGmailMailer(
      env.GMAIL_USER,
      env.GMAIL_APP_PASSWORD,
      env.MAIL_FROM,
    );
  }
  if (env.GMAIL_USER && env.GMAIL_APP_PASSWORD) {
    return createGmailMailer(
      env.GMAIL_USER,
      env.GMAIL_APP_PASSWORD,
      env.MAIL_FROM,
    );
  }
  return createConsoleMailer();
}

// Seam stub — the real factory is implemented in Task 3 (gmail.mailer.ts, Pattern 4:
// smtp.gmail.com:465, secure true, app-password auth) and replaces this declaration
// without changing resolveMailer's resolution rule. The console branch keeps every
// dev/test flow unblocked until the D-01 gate resolves.
function createGmailMailer(): Mailer {
  return {
    async send() {
      throw new Error(
        "MAIL: gmail transport is wired in 02-02 Task 3 — console transport covers dev until then (D-02)",
      );
    },
  };
}
