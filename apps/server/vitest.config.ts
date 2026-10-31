import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "server",
    environment: "node",
    // Neon cold start is 0.5–2s after idle — tolerate it, never add keep-alive polling.
    testTimeout: 30000,
    include: ["src/**/*.test.ts"],
    setupFiles: ["./vitest.setup.ts"],
    // Server test files share ONE Neon dev branch and several of them run GLOBAL batch
    // mutations (04-01's race/selectivity suites, 04-03's maintenance sweeps). Under the
    // default file parallelism those global WHERE clauses see each other's fixture rows
    // mid-run — a sweep can flip a foreign file's row and fail both files' exact-count
    // assertions. Files run one at a time; every file's guarded afterAll deletes its own
    // fixtures before the next file starts (04-03 Task 3).
    fileParallelism: false,
  },
});
