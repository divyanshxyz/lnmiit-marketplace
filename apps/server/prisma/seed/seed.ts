// Seed runner (07-02) — the idempotent, additive-only seeder for the fixture catalog.
// Run manually via tsx; the real run against live Neon waits for the D-10 review +
// D-08 photo handoff in plan 07-05. NEVER run it as part of the test gates — it writes
// real rows and performs real Cloudinary uploads (folder "listings", SP-4's signed
// scope).
//
//   npx tsx apps/server/prisma/seed/seed.ts --dry-run   # print the plan, resolve photo
//                                                        # paths read-only, exit 0 —
//                                                        # no DB query, no upload, no
//                                                        # write of any kind
//   npx tsx apps/server/prisma/seed/seed.ts             # REAL run (reviewed data only)
//
// Idempotency (D-09/D-10): users via upsert with update:{} (a re-seed never mutates an
// existing row — the user's real account may exist by then); listings via a
// findFirst({ where: { slug } }) guard on the deterministic slug. NEVER deleteMany /
// deleteAll — re-seeding against live Neon is additive-only.
import { config } from "dotenv";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Data-only modules: safe as static imports (no side effects at import time).
import { SEED_USERS } from "./users";
import { SEED_LISTINGS } from "./listings";

// SP-2 (the vitest.setup.ts discipline): load the repo-root .env BEFORE any import
// chain can reach src/config/env (it exits the process at import when required keys
// are missing). The path resolves from THIS file's own location — prisma/seed/ sits
// THREE levels below the repo root (seed -> prisma -> apps/server -> root), one more
// than vitest.setup.ts's "two levels" (that analog lives directly in apps/server).
// Deliberately NOT a cwd-relative path: the script must run identically from the repo
// root and from apps/server. ESM note: static imports would hoist above this call —
// that is exactly why the env-dependent singletons below are imported dynamically,
// AFTER this line has executed.
const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../../../.env") });

const LISTING_TTL_DAYS = 30; // the LISTING_TTL_DAYS convention (listing.service.ts)
const TTL_MS = LISTING_TTL_DAYS * 86_400_000;

type PrismaModule = typeof import("../../src/lib/prisma");
let prismaForCleanup: PrismaModule["prisma"] | undefined;

/** Read-only resolution of one photoFiles entry against the seed directory. */
function resolvePhoto(photoPath: string): string {
  return resolve(here, photoPath);
}

/** Dry-run: print the full plan + a read-only photo resolution check; exit 0 always. */
function dryRun(): number {
  const statusCounts: Record<string, number> = {};
  for (const listing of SEED_LISTINGS) {
    statusCounts[listing.status] = (statusCounts[listing.status] ?? 0) + 1;
  }
  console.log(
    "== Seed plan (dry-run — no DB queries, no uploads, no writes) ==",
  );
  console.log(
    `Users to ensure (upsert, update:{}): ${SEED_USERS.length} fixture seller(s)`,
  );
  const breakdown = Object.entries(statusCounts)
    .map(([status, count]) => `${status}: ${count}`)
    .join(", ");
  console.log(
    `Listings: ${SEED_LISTINGS.length} — ${breakdown} (ARCHIVED: 0 by design, D-11)`,
  );

  let missing = 0;
  let referenced = 0;
  for (const listing of SEED_LISTINGS) {
    console.log(
      `  ${listing.slug} [${listing.status}] ${listing.sellerEmail} -> ${listing.photoFiles.join(", ")}`,
    );
    for (const photo of listing.photoFiles) {
      referenced += 1;
      if (!existsSync(resolvePhoto(photo))) {
        // MISSING lines are the D-08 handoff gate: plan 07-05 Task 1 reads this output
        // BEFORE the real run, so a missing photo surfaces as a checklist item instead
        // of failing mid-run after partial uploads. The exit STILL stays 0 — dry-run
        // remains print-only.
        console.log(`  MISSING: ${photo}`);
        missing += 1;
      }
    }
  }
  console.log(
    `Photos: ${referenced} file(s) referenced across ${SEED_LISTINGS.length} listing(s); ${missing} missing on disk under ${resolve(here, "photos")}`,
  );
  console.log("Dry-run complete — nothing was written.");
  return 0;
}

/** Real run: ensure users, then additively seed listings. Returns the exit code. */
async function realRun(): Promise<number> {
  // SP-2: these dynamic imports execute only AFTER the config() call above has loaded
  // the repo-root .env (a static import would hoist above it and evaluate
  // src/config/env.ts unconfigured — it process.exit(1)s on missing keys).
  // SP-3 singletons: import the configured instances — never a second PrismaClient,
  // never a cloudinary.config() call here (that is this repo's L-1 landmine).
  const { prisma } = await import("../../src/lib/prisma");
  const { cloudinary } = await import("../../src/config/cloudinary");
  prismaForCleanup = prisma;

  console.log(
    `[seed] ensuring ${SEED_USERS.length} fixture user(s) — upsert with update:{} (a re-seed never mutates an existing row, D-09)`,
  );
  for (const user of SEED_USERS) {
    await prisma.user.upsert({
      where: { email: user.email },
      update: {}, // additive-only: never mutate an existing row (the user's real account may exist by then)
      create: {
        email: user.email,
        displayName: user.displayName,
        hostel: user.hostel,
        batch: user.batch,
      },
    });
  }
  console.log("[seed] users ensured");

  const sellers = await prisma.user.findMany({
    where: { email: { in: SEED_USERS.map((u) => u.email) } },
    select: { id: true, email: true },
  });
  const sellerIds = new Map(sellers.map((s) => [s.email, s.id]));

  let created = 0;
  let skipped = 0;
  let failed = 0;
  for (const entry of SEED_LISTINGS) {
    try {
      // Idempotency key: the deterministic slug. A row already present (from any prior
      // run) is skipped — never updated, never deleted.
      const existing = await prisma.listing.findFirst({
        where: { slug: entry.slug },
        select: { id: true },
      });
      if (existing) {
        skipped += 1;
        console.log(`[skip] listing already present: ${entry.slug}`);
        continue;
      }

      const sellerId = sellerIds.get(entry.sellerEmail);
      if (!sellerId) {
        throw new Error(
          `seller row missing for ${entry.sellerEmail} (users are ensured first — this should be unreachable)`,
        );
      }

      // Fail-fast BEFORE any upload: resolve every photo path against the seed
      // directory (cwd-independent — same fileURLToPath discipline as the env load).
      // A missing file throws naming the offending path — never silently seed a
      // photo-less listing.
      const absolutePaths = entry.photoFiles.map((photo) => {
        const absolute = resolvePhoto(photo);
        if (!existsSync(absolute)) {
          throw new Error(
            `seed photo missing on disk: ${photo} (resolved ${absolute}) — place the file first (D-08 handoff)`,
          );
        }
        return absolute;
      });

      // Upload into the app's signed scope — folder "listings" is LOAD-BEARING (SP-4):
      // stored publicIds must match ^listings\/[A-Za-z0-9_-]+$ or the owner's first
      // in-app edit 422s on assertImageScope. NEVER a "seed" folder.
      const publicIds: string[] = [];
      for (let index = 0; index < absolutePaths.length; index += 1) {
        const uploaded = await cloudinary.uploader.upload(
          absolutePaths[index],
          {
            folder: "listings",
          },
        );
        publicIds.push(uploaded.public_id);
        console.log(
          `[upload] ${entry.photoFiles[index]} -> ${uploaded.public_id}`,
        );
      }

      // ONE transaction mirroring createListing's shape: the Listing row + its
      // ListingImage rows (sortOrder = array index — the first image is the cover, D-06).
      const now = new Date();
      await prisma.$transaction(async (tx) => {
        const row = await tx.listing.create({
          data: {
            sellerId,
            slug: entry.slug,
            title: entry.title,
            description: entry.description,
            category: entry.category,
            price: entry.price,
            condition: entry.condition,
            negotiable: entry.negotiable,
            hostel: entry.hostel,
            status: entry.status,
            // SP-7 sweep-honest stamps: expiresAt = now + 30d mirrors the
            // createListing TTL convention (AVAILABLE rows sit inside the archive
            // sweep's horizon; if a RESERVED row is ever swept back to AVAILABLE it
            // still carries a truthful expiry). statusChangedAt = a FRESH now for
            // RESERVED rows (the 7-day unreserve sweep must not flip them out of the
            // gate) and for SOLD rows (truthful; they are sweep-immune either way).
            expiresAt: new Date(now.getTime() + TTL_MS),
            statusChangedAt: entry.status === "AVAILABLE" ? undefined : now,
          },
        });
        await tx.listingImage.createMany({
          data: publicIds.map((publicId, index) => ({
            listingId: row.id,
            publicId,
            sortOrder: index,
          })),
        });
      });
      created += 1;
      console.log(`[create] ${entry.slug} (${publicIds.length} image(s))`);
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[failed] ${entry.slug}: ${message}`);
    }
  }

  console.log(
    `[seed] summary: ${created} created, ${skipped} skipped, ${failed} failed (of ${SEED_LISTINGS.length} listing(s))`,
  );
  return failed > 0 ? 1 : 0;
}

async function main(): Promise<number> {
  if (process.argv.includes("--dry-run")) {
    // Dry-run never imports the singletons at all — the Prisma client is lazy, but
    // skipping the import outright guarantees zero DB connection attempts and zero
    // Cloudinary calls, and keeps the dry-run usable even on a machine with no .env.
    return dryRun();
  }
  return realRun();
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error("[seed] fatal:", error);
  process.exitCode = 1;
} finally {
  if (prismaForCleanup) {
    await prismaForCleanup.$disconnect();
  }
}
