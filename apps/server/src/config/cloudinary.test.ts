import { describe, expect, it } from "vitest";

import { cloudinary } from "./cloudinary";
import { env } from "./env";

// L-1 regression guard (04-03 Task 1; 04-RESEARCH Validation Architecture Wave 0): the
// config module must apply the three CLOUDINARY_* env keys at import. cloudinary 2.11.0
// auto-configures ONLY from CLOUDINARY_URL (absent from this repo), so if this module ever
// loses its explicit config() call, every cloudinary.api.* / uploader.destroy call runs
// unconfigured again — Phase 3's destroy path would silently regress to its swallowed
// failures. Read with cloudinary.config() (NO args): config(true) rebuilds from
// CLOUDINARY_URL and would wipe the applied values (verified against the installed SDK's
// lib/config.js). Nothing here asserts or logs the api_secret's value (server-only secret,
// T-03-05) — presence is projected through a boolean so a failure can never print it.
describe("config/cloudinary (L-1 regression guard)", () => {
  it("applies the three CLOUDINARY_* env keys to the SDK config", () => {
    const applied = cloudinary.config();
    expect(applied.cloud_name).toBe(env.CLOUDINARY_CLOUD_NAME);
    expect(applied.api_key).toBe(env.CLOUDINARY_API_KEY);
    expect(Boolean(applied.api_secret)).toBe(true);
  });
});
