// One-off Cloudinary site-asset uploader (21-05): the execution-time tool that
// publishes the landing hero capture (and any future site imagery) to the CDN.
// It imports the config SINGLETON — config/cloudinary.ts is the ONLY init
// point, and the validated env loads with it, so a run without the three
// CLOUDINARY_* keys fails fast at import (the boot env contract). The API
// secret never leaves the server: this is the direct-SDK path, deliberately
// NOT the signed-direct-upload route (that route is requireAuth + rate-capped
// and hardcodes the listings folder — uploads.routes.ts:15).
//
// Run from apps/server:
//
//   npx tsx --env-file=../../.env scripts/upload-site-asset.ts <imagePath> [morePaths...]
//
// Assets land in the "site" folder — NEVER the "listings" namespace: the
// signature route's fixed folder and the Cloudinary purge/sweep workers own
// that namespace (the orphan purge reasons about listing assets), so site
// material must stay structurally outside it.
//
// Prints one JSON line per asset: public_id, the REAL width/height (the hero
// img dimension attributes — zero CLS inside the reserved frame), and BOTH
// delivery URL shapes — the raw one and the derived 1200x630 crop. The crop
// shape carries ONLY the deterministic transform trio (no automatic
// format/quality negotiation: crawler Accept sets are not browser-grade and a
// negotiated response can break link previews — 21-RESEARCH Pitfall 4), which
// is exactly the og:image row's URL.
import { cloudinary } from "../src/config/cloudinary";

const SITE_FOLDER = "site";
const OG_TRANSFORM_TRIO = "w_1200,h_630,c_fill";

async function main(): Promise<number> {
  const assetPaths = process.argv.slice(2);
  if (assetPaths.length === 0) {
    console.error(
      "Usage: npx tsx --env-file=../../.env scripts/upload-site-asset.ts <imagePath> [morePaths...]",
    );
    return 1;
  }
  for (const assetPath of assetPaths) {
    const res = await cloudinary.uploader.upload(assetPath, {
      folder: SITE_FOLDER,
    });
    console.log(
      JSON.stringify({
        public_id: res.public_id,
        width: res.width,
        height: res.height,
        raw_url: res.secure_url,
        og_url_1200x630: res.secure_url.replace(
          "/upload/",
          `/upload/${OG_TRANSFORM_TRIO}/`,
        ),
      }),
    );
  }
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
