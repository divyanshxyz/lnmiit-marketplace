import { Worker } from "bullmq";

import { env } from "../config/env";
import { redis } from "../config/redis";

import type { Mailer } from "./mailer/mailer";
import { resolveMailer } from "./mailer/mailer";
import type { MailJob } from "./mail.types";
import { mailJobSchema } from "./mail.types";

// The processor is exported for tests: unit tests inject a recording Mailer, the real
// worker resolves the transport through resolveMailer(env) — the D-01/D-02 seam.
// Sending lives HERE, in the worker processor — never in request handlers (WORK-01).

/**
 * Integer paise → "₹5,000" — ₹ + en-IN grouping, no decimals, mirroring the client
 * price formatter's grouping (apps/client priceFormat.ts; the UI-SPEC binds offer
 * amounts to the same rendering). 0 cannot occur: the shared offer schema's floor is ₹1.
 */
function formatRupees(paise: number): string {
  return `₹${new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: 0,
  }).format(paise / 100)}`;
}

/**
 * Teaser HTML escaping: senderName and listingTitle are user-controlled strings —
 * interpolated into the html part only after entity-escaping so a crafted title cannot
 * inject markup into the email. The text part is plain text and needs no escaping.
 */
function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export async function processMailJob(
  job: { data: unknown },
  mailer: Mailer,
): Promise<void> {
  // Parse on entry: a malformed payload fails the job loudly instead of sending garbage.
  const payload = mailJobSchema.parse(job.data);
  if (payload.kind === "otp") {
    const subject = "Your LNMIIT Marketplace sign-in code";
    const text = `Your LNMIIT Marketplace sign-in code is ${payload.code}. It expires in 10 minutes.`;
    const html = `<p>Your LNMIIT Marketplace sign-in code is <strong>${payload.code}</strong>.</p><p>It expires in 10 minutes.</p>`;
    await mailer.send({ to: payload.to, subject, text, html });
    return;
  }
  // Phase 6 moderation kinds (D-13, 06-02): FIXED copy only — no admin note, no report
  // detail, no reporter identity can ever interpolate (SAFE-01: the reported party
  // never learns who reported them). listingTitle is the sole user-controlled string
  // and renders through the escapeHtml discipline (T-06-06); ban-notice carries no
  // user-controlled string at all.
  if (payload.kind === "listing-takedown") {
    const subject = "Your listing was taken down";
    const teaser = `Your listing "${payload.listingTitle}" was removed by moderators.`;
    const why =
      "Listings are taken down when they break the marketplace rules — for example scams, spam, prohibited items, or harassment. If you think this was a mistake, contact the marketplace moderators.";
    const text = `${teaser}\n\n${why}`;
    const html = `<p>${escapeHtml(teaser)}</p><p>${why}</p>`;
    await mailer.send({ to: payload.to, subject, text, html });
    return;
  }
  if (payload.kind === "ban-notice") {
    const subject = "Your account has been banned";
    const body =
      "Your account has been banned from LNMIIT Marketplace. Bans happen when an account breaks the marketplace rules. If you think this was a mistake, contact the marketplace moderators.";
    await mailer.send({
      to: payload.to,
      subject,
      text: body,
      html: `<p>${body}</p>`,
    });
    return;
  }
  // 16-04 first-link notification (AUTH-08): FIXED copy like the moderation kinds —
  // the strictObject envelope structurally carries no user-controlled string beyond
  // the recipient (the recipient sees their own address in their inbox; no email,
  // sub, or token material is ever interpolated into the body).
  if (payload.kind === "google-linked") {
    const subject = "Google sign-in linked";
    const body =
      "Your LNMIIT Marketplace account can now be signed into with Google. If this wasn't you, contact the marketplace moderators.";
    await mailer.send({
      to: payload.to,
      subject,
      text: body,
      html: `<p>${body}</p>`,
    });
    return;
  }
  // CHAT-05 teaser templates (D-15/D-16): two lines only — the teaser sentence with the
  // UI-SPEC copy, then the deep link into the room. The chat payloads structurally
  // carry no message body, so no template can leak chat content (T-05-12); the
  // removeOnComplete: true queue default keeps even these teaser payloads out of Redis.
  const deepLink = `${env.CLIENT_URL}/chats/${payload.roomId}`;
  let subject: string;
  let teaser: string;
  if (payload.kind === "chat-message") {
    subject = "New message on LNMIIT Marketplace";
    teaser = `${payload.senderName} sent you a message about ${payload.listingTitle}.`;
  } else if (payload.kind === "chat-offer") {
    subject = `New offer on ${payload.listingTitle}`;
    teaser = `${payload.senderName} made an offer of ${formatRupees(payload.amount)} on ${payload.listingTitle}.`;
  } else if (payload.outcome === "accepted") {
    subject = `Your offer was accepted on ${payload.listingTitle}`;
    teaser = `${payload.senderName} accepted your ${formatRupees(payload.amount)} offer on ${payload.listingTitle}.`;
  } else if (payload.outcome === "declined") {
    subject = `Your offer was declined on ${payload.listingTitle}`;
    teaser = `${payload.senderName} declined your ${formatRupees(payload.amount)} offer on ${payload.listingTitle}.`;
  } else {
    subject = `You received a counter offer on ${payload.listingTitle}`;
    teaser = `${payload.senderName} countered with ${formatRupees(payload.amount)} on ${payload.listingTitle}.`;
  }
  const text = `${teaser}\n\nOpen the conversation: ${deepLink}`;
  const html = `<p>${escapeHtml(teaser)}</p><p><a href="${deepLink}">Open the conversation</a></p>`;
  await mailer.send({ to: payload.to, subject, text, html });
}

// Starts the in-process mail worker. Options are the Upstash command-budget tuning
// (02-RESEARCH Pattern 1 / Pitfall 2): the defaults would idle-poll ~430K commands/month
// and alone exhaust the 500K/month free tier; the tuned values idle at ~50K/month with
// zero delivery-latency cost (BRPOPLPUSH unblocks immediately when a job arrives).
export async function startMailWorker(): Promise<Worker<MailJob>> {
  const mailer = resolveMailer(env);
  // Boot-time transport verification: when the gmail branch is selected, a wrong
  // app-password or blocked port surfaces as EAUTH/ECONNREFUSED in seconds at startup
  // instead of at the first OTP (Pitfall 6).
  if (mailer.verify) {
    await mailer.verify();
  }
  return new Worker<MailJob>("mail", (job) => processMailJob(job, mailer), {
    connection: redis, // shared singleton; BullMQ duplicates it internally for blocking
    concurrency: 1, // one email at a time — a flood cannot parallelize past the send budget
    drainDelay: 60, // idle long-poll every 60s instead of every 5s (the #1 budget lever)
    stalledInterval: 300000, // stalled-check sweep every 5 min instead of every 30s
  });
}
