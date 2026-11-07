import http from "http";

import type { Worker } from "bullmq";

import { createApp } from "./app";
import { env } from "./config/env";
import { redis } from "./config/redis";
import { prisma } from "./lib/prisma";
import { syncAdminRoles } from "./services/admin-sync.service";
import { createSocketServer } from "./sockets/io";
import { startMailWorker } from "./workers/mail.worker";
import type { MailJob } from "./workers/mail.types";
import { startMaintenanceWorker } from "./workers/maintenance.worker";
import { mailQueue, maintenanceQueue } from "./workers/queues";

// Composition root: ONE shared http.Server so Phase 5 Socket.io attaches to the same
// server object without architectural change (single-process topology).
const server = http.createServer(createApp());

// Phase 5 Socket.io attaches HERE (05-03): the typed gateway on the shared server —
// handshake cookie auth, membership-checked joins, in-memory presence — and the same
// call arms the 05-01 emitter seam (setIo), turning the services' post-commit
// emitToRoom calls from no-ops into live fan-out.
const io = createSocketServer(server);

server.listen(env.PORT, () => {
  console.log(`server listening on port ${env.PORT}`);
});

// D-01 boot sync (06-03): reconcile User.role with the ADMIN_EMAILS env allowlist —
// promote every allowlisted email, demote every ADMIN no longer in it. Runs ONCE per
// boot, fire-and-forget AFTER listen (BR-06-1: the top-level await before listen made
// any boot-time DB blip fatal to the process — observed crash + hang in UAT — so boot
// must never gate on it; failures log, startup proceeds). Shutdown order is untouched.
void syncAdminRoles().catch((err: unknown) => {
  console.error("[boot] admin role sync failed (non-fatal):", err);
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

// Graceful shutdown — the order IS the contract (02-RESEARCH Pattern 1; extended 04-03;
// extended again 05-03 with io.close() FIRST, RESEARCH Pattern 7). io.close() is the
// first teardown step because it does BOTH jobs in one call — it disconnects every
// socket client AND closes the underlying HTTP server (socket.io server-api caveat) —
// so the old leading `server.close()` await was relocated to belt-and-braces AFTER it:
// server.close() alone stops accepting new connections but waits for existing ones to
// end, and an open WebSocket never ends on its own — SIGTERM would hang until forced
// (Pitfall 1). Effective order: HTTP+io (one call) → maintenance worker → mail worker
// → queues → redis → prisma.
// Launch observability (07-03): each teardown step below logs a bracketed shutdown
// marker immediately before its await, so a deploy/stop-triggered SIGTERM prints the
// contract order in the host's stdout logs — io → http → maintenance worker → mail
// worker → queues (both queue closes) → redis → prisma. Purely additive: the await
// order and every comment above stay byte-identical.
async function shutdown(): Promise<void> {
  console.log("[shutdown] io: closing socket.io server");
  await io.close();
  // Harmless belt-and-braces: io.close() already closed the HTTP server, so this
  // resolves immediately — kept so the express-composition contract stays explicit.
  console.log(
    "[shutdown] http: closing HTTP server (belt-and-braces after io.close)",
  );
  await new Promise<void>((resolve) => server.close(() => resolve()));
  console.log("[shutdown] maintenance worker: closing worker");
  await maintenanceWorker.close();
  console.log("[shutdown] mail worker: closing worker");
  await mailWorker.close();
  console.log("[shutdown] queues: closing mail + maintenance queues");
  await mailQueue.close();
  await maintenanceQueue.close();
  console.log("[shutdown] redis: closing connection");
  await redis.quit();
  console.log("[shutdown] prisma: disconnecting");
  await prisma.$disconnect();
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

// Tree-wide backstop behind the sockets gateway's own containment (CR-02, 05-10):
// installing a handler replaces Node 22's default unhandled-rejection throw, so any
// future uncontained rejection anywhere in this composition root degrades to a log
// line instead of a process exit — log, never exit; the shutdown contract above is
// untouched.
process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection contained:", reason);
});
