import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";
import { env } from "../config/env";

// Singleton PrismaClient — one Neon pool per process; never instantiate per module
// (each client opens its own pool and churns free-tier connections).
// The adapter carries the POOLED DATABASE_URL; TLS certificate verification stays ON
// (if P1010 ever appears on this Windows box, the fix is NODE_EXTRA_CA_CERTS or
// node --use-openssl-ca — never disabling verification).
const adapter = new PrismaPg({ connectionString: env.DATABASE_URL });

export const prisma = new PrismaClient({ adapter });
