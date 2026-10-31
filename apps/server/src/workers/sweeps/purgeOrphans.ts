import { cloudinary } from "../../config/cloudinary";
import { prisma } from "../../lib/prisma";

// WORK-03 orphan purge (04-03): list the live Cloudinary assets under the signed
// listings/ prefix, subtract EVERY publicId the database knows, apply the upload-age
// grace, then batch-delete the remainder by explicit public_id only.
//
// Safety architecture (T-04-04):
// - The DB is the SOLE source of truth for "referenced": the cross-check reads ALL
//   ListingImage.publicId rows with NO deletedAt filter anywhere — a tombstoned
//   listing's images are still live rows (Pattern 7 tombstone discipline), so a deleted
//   listing can never make its assets look orphaned.
// - Assets uploaded-but-unattached have NO ListingImage row (the client uploads directly;
//   rows appear only at listing create) — that asymmetry IS the orphan definition.
// - ORPHAN_GRACE_HOURS = 48: the roadmap floor is ≥24h; 48 gives margin above any
//   plausible form-abandonment window (Pitfall 6 — a slow create must never lose its
//   already-uploaded asset to the 3 AM sweep). Grace is enforced on the Admin API's
//   created_at, never on DB rows.
// - NEVER delete_resources_by_prefix: deletion happens ONLY by explicit public_id, in
//   batches of ≤100 (the documented per-request cap), AFTER the cross-check.
// - Dry-run (the shipped SWEEP_DRY_RUN=true default) logs the candidates and deletes
//   NOTHING; enforcement flips via SWEEP_DRY_RUN="false" in .env + a process restart.
// - Best-effort per batch: an Admin API error (HTTP 420 rate limit included) is caught,
//   logged, and the sweep CONTINUES with later batches — one failed batch never kills
//   the sweep (the listing.service destroy-loop shape).

/** Upload-age grace above the roadmap's ≥24h floor (Research A5 margin). */
export const ORPHAN_GRACE_HOURS = 48;

/** The documented Admin API per-page maximum. */
const PAGE_SIZE = 500;

/**
 * Narrow structural seam over the Cloudinary Admin API surface the purge uses — the
 * configured cloudinary.api satisfies it, and maintenance.worker.test.ts injects a
 * recording double so purge tests never touch real Cloudinary.
 */
export interface CloudinaryAdminApi {
  resources(options: {
    resource_type: "image";
    type: "upload";
    prefix: string;
    max_results: number;
    next_cursor?: string;
  }): Promise<{
    resources: { public_id: string; created_at: string }[];
    next_cursor?: string;
  }>;
  delete_resources(
    publicIds: string[],
    options: { resource_type: "image"; type: "upload" },
  ): Promise<unknown>;
}

/** One Cloudinary asset under the listings/ prefix, as the Admin API reports it. */
export interface ListingAsset {
  publicId: string;
  createdAt: Date;
}

/**
 * Paginates api.resources({ resource_type: "image", type: "upload", prefix: "listings/",
 * max_results: 500, next_cursor }) collecting { publicId, createdAt } per resource
 * (created_at is the Admin API response field; next_cursor is absent on the last page).
 * The api parameter is the injected seam — tests pass a recording double, the worker
 * passes the configured cloudinary.api.
 */
export async function listAllListingAssets(
  api: CloudinaryAdminApi,
): Promise<ListingAsset[]> {
  const assets: ListingAsset[] = [];
  let nextCursor: string | undefined;
  do {
    const res = await api.resources({
      resource_type: "image",
      type: "upload",
      prefix: "listings/",
      max_results: PAGE_SIZE,
      next_cursor: nextCursor,
    });
    for (const resource of res.resources) {
      assets.push({
        publicId: resource.public_id,
        createdAt: new Date(resource.created_at),
      });
    }
    nextCursor = res.next_cursor; // absent on the last page — the loop terminates
  } while (nextCursor);
  return assets;
}

/**
 * The WORK-03 sweep body. `api` defaults to the configured cloudinary.api at CALL time
 * (run-time resolution — the enforcement flip and the singleton are both read live);
 * tests inject the recording double instead.
 */
export async function runPurgeOrphans(
  now: Date,
  opts: { dryRun: boolean; api?: CloudinaryAdminApi },
): Promise<void> {
  const api = opts.api ?? cloudinary.api;
  const assets = await listAllListingAssets(api);

  // The referenced set: EVERY ListingImage.publicId — distinct over a small table, one
  // cheap query. NO deletedAt filter (see the header: tombstoned listings' images stay
  // referenced; deleteListing never destroyed assets for exactly this reason).
  const referenced = new Set(
    (
      await prisma.listingImage.findMany({
        select: { publicId: true },
        distinct: ["publicId"],
      })
    ).map((row) => row.publicId),
  );

  const graceCutoff = now.getTime() - ORPHAN_GRACE_HOURS * 3_600_000;
  const candidates = assets
    .filter(
      (asset) =>
        !referenced.has(asset.publicId) &&
        asset.createdAt.getTime() <= graceCutoff,
    )
    .map((asset) => asset.publicId);

  if (opts.dryRun) {
    console.log("[sweep:dry-run] purge-orphans candidates:", candidates);
    return;
  }

  // Batched explicit-id deletes — the documented per-request cap is 100 public_ids.
  for (let i = 0; i < candidates.length; i += 100) {
    const chunk = candidates.slice(i, i + 100);
    try {
      await api.delete_resources(chunk, {
        resource_type: "image",
        type: "upload",
      });
    } catch (error) {
      console.error(
        "Cloudinary orphan-purge batch failed (best-effort):",
        error,
      );
    }
  }
}
