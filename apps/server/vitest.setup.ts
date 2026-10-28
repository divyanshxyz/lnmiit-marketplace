// Server-test setup: loads the repo-root .env into process.env BEFORE any test module
// imports the fail-fast env module (src/config/env.ts exits the process at import when
// DATABASE_URL is absent). Without this file, env.test.ts, health.routes.test.ts and
// foundation.db.test.ts all die on import and npm test cannot pass.
//
// The path is resolved from THIS file's own location (two levels up to the repo root) —
// deliberately NOT a cwd-relative "../../.env", because the suite runs under two different
// cwds (npm test at the repo root and npm test -w @lnm/server in apps/server) and a
// cwd-relative path would point outside the repo in the first case.
import { config } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../../.env") });
