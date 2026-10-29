import { fileURLToPath } from "node:url";
import { defineProject } from "vitest/config";

export default defineProject({
  resolve: {
    // Same alias as vite.config.ts — the vendored components are imported as @/x.
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    name: "client",
    // jsdom: the 02-05 auth-screen tests render React components (splash, screens)
    // — the apiError suite runs unchanged under jsdom too.
    environment: "jsdom",
    include: ["src/**/*.test.tsx", "src/**/*.test.ts"],
  },
});
