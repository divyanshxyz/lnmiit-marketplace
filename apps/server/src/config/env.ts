import { z } from "zod";

// Zod-validated environment, parsed once at boot (Pattern 2, SC1).
// Fail-fast at import: any process entry point that imports this module with an invalid
// environment crashes at startup, not at first request.
export const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.url(), // pooled -pooler host (runtime, adapter)
  DIRECT_URL: z.url(), // direct host (CLI/migrations via prisma.config.ts)
  CLIENT_URL: z.url().default("http://localhost:5173"),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment:", z.treeifyError(parsed.error));
  process.exit(1);
}

export const env = parsed.data;
