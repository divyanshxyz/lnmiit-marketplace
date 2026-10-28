// Prisma 7 config — the CLI (migrate/status/generate) connects to the DIRECT (non-pooled)
// Neon host; the runtime PrismaClient never reads this URL (it gets the POOLED host from
// its driver adapter, see src/lib/prisma.ts). v6-style directUrl in schema.prisma is removed.
//
// Load the repo-root .env FIRST via dotenv with an EXPLICIT path: every prisma CLI
// invocation in this repo runs with cwd=apps/server (root db:* scripts use -w @lnm/server),
// where no .env exists — bare "dotenv/config" resolves against process.cwd() with no upward
// walk, and Prisma 7 never auto-loads .env (a miss throws PrismaConfigEnvError even for
// commands that never touch the DB).
import { config as dotenvConfig } from "dotenv";
dotenvConfig({ path: "../../.env" });

import { defineConfig, env } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: env("DIRECT_URL"),
  },
});
