import nodemailer from "nodemailer";

import type { Mailer } from "./mailer";

// Gmail SMTP transport (D-01), built exactly per 02-RESEARCH Pattern 4:
//   - host smtp.gmail.com, port 465, secure TRUE — 465 is implicit TLS; 587 would be
//     STARTTLS with secure:false (the classic v6-tutorial trap, Pitfall 6).
//   - auth is the 16-digit APP password only — regular account passwords are rejected
//     for SMTP since the "less secure apps" removal (Pitfall 6).
// No pooling: campus OTP volume is tiny and consumer Gmail caps at 500 sends/day
// (documented in .env.example); the 02-03 daily budget keeps headroom below it.
export function createGmailMailer(
  user: string,
  appPassword: string,
  from: string,
): Mailer {
  const transport = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true, // 465 = implicit TLS; 587 would be secure:false + STARTTLS
    auth: { user, pass: appPassword },
  });
  return {
    async send(msg) {
      await transport.sendMail({ from, ...msg });
    },
    async verify() {
      // One handshake at worker boot — EAUTH (wrong/not-an-app password) or
      // ECONNREFUSED (network/port) surfaces in seconds instead of at first OTP.
      await transport.verify();
    },
  };
}
