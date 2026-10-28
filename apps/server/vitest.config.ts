import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "server",
    environment: "node",
    // Neon cold start is 0.5–2s after idle — tolerate it, never add keep-alive polling.
    testTimeout: 30000,
    include: ["src/**/*.test.ts"],
    setupFiles: ["./vitest.setup.ts"],
  },
});
