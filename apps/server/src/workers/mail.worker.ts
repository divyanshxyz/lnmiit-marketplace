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
export async function processMailJob(
  job: { data: unknown },
  mailer: Mailer,
): Promise<void> {
  // Parse on entry: a malformed payload fails the job loudly instead of sending garbage.
  const payload = mailJobSchema.parse(job.data);
  const subject = "Your LNMIIT Marketplace sign-in code";
  const text = `Your LNMIIT Marketplace sign-in code is ${payload.code}. It expires in 10 minutes.`;
  const html = `<p>Your LNMIIT Marketplace sign-in code is <strong>${payload.code}</strong>.</p><p>It expires in 10 minutes.</p>`;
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
