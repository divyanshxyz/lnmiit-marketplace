import { v2 as cloudinary } from "cloudinary";

import { env } from "./env";

// Configured Cloudinary v2 singleton — the L-1 landmine fix (04-03 Task 1, 04-RESEARCH
// Pitfall 1, verified three ways). cloudinary 2.11.0's auto-config reads ONLY
// process.env.CLOUDINARY_URL (lib/config.js:105-127), which this repo does not set —
// its .env and envSchema carry the individual CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY /
// CLOUDINARY_API_SECRET keys instead. Without this explicit config() call at boot, every
// cloudinary.api.* / uploader.destroy call runs against an EMPTY config: Phase 3's
// best-effort image-diff destroy has been silently failing inside its try/catch
// ("Cloudinary destroy failed (best-effort)"), and any WORK-03 Admin API call would fail
// the same way. This module is the ONLY init point — import the singleton, never call
// cloudinary.config() elsewhere. Reading the applied config back must use config() with
// NO arguments: config(true) rebuilds the config from CLOUDINARY_URL and wipes the
// explicitly applied values (verified against the installed SDK source).
cloudinary.config({
  cloud_name: env.CLOUDINARY_CLOUD_NAME,
  api_key: env.CLOUDINARY_API_KEY,
  api_secret: env.CLOUDINARY_API_SECRET,
});

export { cloudinary };
