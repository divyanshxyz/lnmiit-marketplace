import http from "http";
import { createApp } from "./app";
import { env } from "./config/env";
import { prisma } from "./lib/prisma";

// Composition root: ONE shared http.Server so Phase 5 Socket.io attaches to the same
// server object without architectural change (single-process topology).
const server = http.createServer(createApp());

server.listen(env.PORT, () => {
  console.log(`server listening on port ${env.PORT}`);
});

// Graceful shutdown: stop accepting connections, then close the DB pool.
async function shutdown(): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await prisma.$disconnect();
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
