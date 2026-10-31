import { Worker } from "bullmq";

import { cloudinary } from "../config/cloudinary";
import { env } from "../config/env";
import { redis } from "../config/redis";

import type { MaintenanceJobName } from "./maintenance.types";
import { maintenanceJobNameSchema } from "./maintenance.types";
import { maintenanceQueue } from "./queues";
import { archiveExpiredSweep } from "./sweeps/archiveExpired";
import { runPurgeOrphans } from "./sweeps/purgeOrphans";
import { unreserveStaleSweep } from "./sweeps/unreserveStale";

// The maintenance worker (WORK-02/03/04, 04-03): three repeatable sweeps on ONE queue,
// ONE Worker, and the shared redis singleton. Repeatable upsertJobScheduler schedulers
// ONLY — zero per-listing delayed jobs, zero QueueEvents, zero polling anywhere
// (WORK-04: each of those either floods Upstash with scheduled zset churn or idle-polls
// the 500K commands/month free tier into the ground).
//
// Upstash command budget math (Pitfall 7; the mail worker is the anchor): the tuned
// options below idle a worker at ~50K commands/month. The maintenance topology adds three
// job runs — hourly + hourly + daily ≈ 1,490 runs/month — at ~6–10 Redis commands per job
// run (04-RESEARCH A1), i.e. ~10–15K commands/month, projecting ≈100–115K process-wide
// against the 500K cap. A second Worker on DEFAULTS would idle at ~430K commands/month by
// itself — the exact failure mode this file refuses.

/**
 * The Upstash command-budget tuning — VERBATIM the mail worker's values (Pitfall 7: a
 * second Worker on defaults would idle at ~430K commands/month and alone exhaust the
 * 500K/month free tier; mail.worker.ts lines 26-29 name this exact failure mode).
 * Exported as a const so maintenance.worker.test.ts asserts the REAL options mechanically
 * without constructing a Worker (which would touch Upstash — the mail worker's test owns
 * that exclusivity).
 */
export const MAINTENANCE_WORKER_OPTIONS = {
  concurrency: 1, // one sweep at a time — a backlog cannot parallelize past the budget
  drainDelay: 60, // idle long-poll every 60s instead of every 5s (the #1 budget lever)
  stalledInterval: 300000, // stalled-check sweep every 5 min instead of every 30s
} as const;

/**
 * Parse-on-entry dispatch (mail.worker.ts's processMailJob idiom): job.name validates
 * against the maintenanceJobNameSchema union FIRST, so an unknown name FAILS the job
 * loudly instead of silently no-oping. dryRun is read from env at RUN time — the
 * enforcement flip is SWEEP_DRY_RUN="false" in .env + a process restart, a deploy-config
 * change, never a code change.
 */
export async function processMaintenanceJob(job: {
  name: string;
}): Promise<void> {
  const name: MaintenanceJobName = maintenanceJobNameSchema.parse(job.name);
  switch (name) {
    case "archive-expired":
      return archiveExpiredSweep(new Date(), { dryRun: env.SWEEP_DRY_RUN });
    case "unreserve-stale":
      return unreserveStaleSweep(new Date(), { dryRun: env.SWEEP_DRY_RUN });
    case "purge-orphans":
      // The configured singleton's api is passed explicitly — the purge's default
      // resolves the same object, but the call-site keeps the seam visible.
      return runPurgeOrphans(new Date(), {
        dryRun: env.SWEEP_DRY_RUN,
        api: cloudinary.api,
      });
  }
}

/**
 * Starts the in-process maintenance worker and (re)registers the repeatable schedulers.
 * Registration is an IDEMPOTENT UPSERT (bullmq 6.5 upsertJobScheduler) — safe to re-run
 * on every boot; the schedule lives in Redis and survives restarts. The three (04-03):
 * archive-expired hourly at :00 (WORK-02), unreserve-stale hourly at :10 — offset so the
 * two DB sweeps never share an instant (D-02) — and purge-orphans daily 03:00
 * Asia/Kolkata (WORK-03; the campus's low-traffic window — a daily sweep is ~1 Admin API
 * list request + ≤N/100 deletes, two orders under the free tier's 500 requests/hour).
 */
export async function startMaintenanceWorker(): Promise<Worker> {
  await maintenanceQueue.upsertJobScheduler(
    "archive-expired",
    { pattern: "0 * * * *" },
    { name: "archive-expired" },
  );
  await maintenanceQueue.upsertJobScheduler(
    "unreserve-stale",
    { pattern: "10 * * * *" },
    { name: "unreserve-stale" },
  );
  await maintenanceQueue.upsertJobScheduler(
    "purge-orphans",
    { pattern: "0 3 * * *", tz: "Asia/Kolkata" },
    { name: "purge-orphans" },
  );
  return new Worker("maintenance", (job) => processMaintenanceJob(job), {
    connection: redis, // shared singleton; BullMQ duplicates it internally for blocking
    ...MAINTENANCE_WORKER_OPTIONS,
  });
}
