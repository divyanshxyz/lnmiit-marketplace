import { fileURLToPath } from "node:url";
import { defineProject } from "vitest/config";

export default defineProject({
  // Mirror vite.config.ts's envDir (UI-review W2): the repo-root .env is the
  // single secret source (Phase 1 D-07 / G-3-2), but Vite defaults to the app
  // dir — without envDir the vitest module graph (which supersedes
  // vite.config.ts here) never sees VITE_CLOUDINARY_CLOUD_NAME and every
  // suite touching a Cloudinary delivery URL false-reds in bare-shell runs.
  envDir: fileURLToPath(new URL("../../", import.meta.url)),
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
