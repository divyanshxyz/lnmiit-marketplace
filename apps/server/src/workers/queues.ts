import { Queue } from "bullmq";

import { redis } from "../config/redis";

import type { MailJob } from "./mail.types";

// The one mail queue (WORK-01): producers (02-03's authService) add jobs here, the
// in-process worker consumes them. Built on the shared 02-01 redis singleton — one
// producer connection per process protects the Upstash command budget.
export const mailQueue = new Queue<MailJob>("mail", {
  connection: redis,
  defaultJobOptions: {
    // The job payload carries the transient plaintext OTP (Postgres stores only the
    // SHA-256 hash) — completed jobs are removed IMMEDIATELY so the code does not
    // persist in Redis (T-02-03). BullMQ's `count: N` shape keeps the most recent N
    // completions, which would retain plaintext codes and defeat the purge — the plan's
    // own getJob-null acceptance criterion is the authoritative contract (Rule 1 fix).
    removeOnComplete: true,
    // Failed jobs keep a 7-day tail for diagnosis (SMTP outages), then are removed.
    removeOnFail: { age: 604800 },
    // SMTP hiccups retry with exponential backoff instead of dropping the OTP.
    attempts: 3,
    backoff: { type: "exponential", delay: 2000 },
  },
});
