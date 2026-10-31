import http from "http";

import type { Worker } from "bullmq";

import { createApp } from "./app";
import { env } from "./config/env";
import { redis } from "./config/redis";
import { prisma } from "./lib/prisma";
import { startMailWorker } from "./workers/mail.worker";
import type { MailJob } from "./workers/mail.types";
import { startMaintenanceWorker } from "./workers/maintenance.worker";
import { mailQueue, maintenanceQueue } from "./workers/queues";

// Composition root: ONE shared http.Server so Phase 5 Socket.io attaches to the same
// server object without architectural change (single-process topology).
const server = http.createServer(createApp());

server.listen(env.PORT, () => {
  console.log(`server listening on port ${env.PORT}`);
});

// The mail worker lives in this same process (WORK-01): started right after listen. A
// gmail-transport boot failure (missing production credentials, EAUTH at verify) crashes
// startup here — fail fast instead of silently running without mail.
const mailWorker: Worker<MailJob> = await startMailWorker();

// The maintenance worker (WORK-02/03/04, 04-03) lives in this same process beside the
// mail worker: three repeatable sweeps on the shared redis singleton. Scheduler
// registration (inside startMaintenanceWorker) is an idempotent upsert — safe on every
// boot; the schedule lives in Redis and survives restarts.
const maintenanceWorker: Worker = await startMaintenanceWorker();

// Graceful shutdown — the order IS the contract (02-RESEARCH Pattern 1; extended 04-03):
// stop accepting HTTP, close the maintenance worker BEFORE the mail worker so an
// in-flight sweep or send finishes before its Redis connection dies, then the queues,
// then Redis, then the DB pool. Order: HTTP → maintenance worker → mail worker → queues
// → redis → prisma.
async function shutdown(): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await maintenanceWorker.close();
  await mailWorker.close();
  await mailQueue.close();
  await maintenanceQueue.close();
  await redis.quit();
  await prisma.$disconnect();
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
