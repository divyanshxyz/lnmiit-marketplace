import { defineConfig } from "vitest/config";

// Root Vitest projects config (Code Example 10): each package owns its own
// vitest.config.ts with a UNIQUE test.name (Pitfall 7 — directory projects do not
// inherit root options, and duplicate names throw).
//
// Files run one at a time — via the `--no-file-parallelism` flag in the root `test`
// script, NOT a container-level test option (04-03 Task 3): the server project's test
// files share ONE Neon dev branch and several run GLOBAL batch mutations (04-01's
// race/selectivity suites, 04-03's maintenance sweeps) whose exact-count assertions
// break when two files' WHERE clauses see each other's fixture rows mid-run. A
// fileParallelism set on the projects container is silently ignored by the root
// maxWorkers resolution (proven: the D-01 race test passed under a direct workspace run
// and kept failing under `npm test` until the CLI flag landed), so the flag lives in
// the script. apps/server/vitest.config.ts carries the same option for direct
// workspace runs that bypass this file.
export default defineConfig({
  test: {
    projects: ["apps/*", "packages/*"],
  },
});
