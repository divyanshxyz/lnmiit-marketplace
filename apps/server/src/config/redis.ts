import { Redis } from "ioredis";

import { env } from "./env";

// Singleton ioredis connection — BullMQ opens at least one connection per Queue/Worker
// class, so the whole process shares this ONE producer connection to protect the
// Upstash free-tier command budget (500K commands/month).
export const redis = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: null, // BullMQ requirement for any connection passed to a Worker
  tls: {}, // Upstash TCP endpoint requires TLS
  // no keyPrefix — BullMQ manages its own prefix and breaks with ioredis keyPrefix
});
