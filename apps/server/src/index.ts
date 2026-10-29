import http from "http";

import type { Worker } from "bullmq";

import { createApp } from "./app";
import { env } from "./config/env";
import { redis } from "./config/redis";
import { prisma } from "./lib/prisma";
import { startMailWorker } from "./workers/mail.worker";
import type { MailJob } from "./workers/mail.types";
import { mailQueue } from "./workers/queues";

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

// Graceful shutdown — the order IS the contract (02-RESEARCH Pattern 1): stop accepting
// HTTP, close the worker FIRST so an in-flight send finishes before its Redis connection
// dies, then the queue, then Redis, then the DB pool.
async function shutdown(): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await mailWorker.close();
  await mailQueue.close();
  await redis.quit();
  await prisma.$disconnect();
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
