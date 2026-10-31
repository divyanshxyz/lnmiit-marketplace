import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // G-3-2 (UAT): the repo-root .env is the single secret source (Phase 1 D-07),
  // but Vite defaults to the app dir — without envDir the client bundle never
  // sees VITE_CLOUDINARY_CLOUD_NAME and every delivery URL renders /undefined/.
  envDir: fileURLToPath(new URL("../../", import.meta.url)),
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    proxy: {
      "/api": { target: "http://localhost:3000", changeOrigin: true },
      // Wired now per D-07, consumed in Phase 5:
      "/socket.io": {
        target: "ws://localhost:3000",
        ws: true,
        rewriteWsOrigin: true,
      },
    },
  },
});
