import { defineConfig } from "vitest/config";

// Root Vitest projects config (Code Example 10): each package owns its own
// vitest.config.ts with a UNIQUE test.name (Pitfall 7 — directory projects do not
// inherit root options, and duplicate names throw).
export default defineConfig({
  test: {
    projects: ["apps/*", "packages/*"],
  },
});
