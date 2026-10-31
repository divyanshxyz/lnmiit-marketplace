import type { SavedListing } from "@lnm/shared";
import { AppError } from "../api/middleware/appError";
import {
  listFavorites,
  listFavoriteSlugs,
  resolveFavoriteSlug,
  saveFavorite,
  unsaveFavorite,
} from "../repositories/favorite.repo";

// Favorite service (FAV-01/02, 04-02): thin slug→id orchestration over favorite.repo.
// IDENTITY: every call is keyed on the route's req.user.id parameter — never the
// request body (T-02-14). 404 PARITY (T-04-03): a slug that is missing, tombstoned, or
// foreign-owned answers the same AppError 404 NOT_FOUND — no existence leak.
// IDEMPOTENCY CONTRACT: save collapses P2002 to success (the @@unique([userId,
// listingId]) backstop is the serialization point — no transaction needed); unsave is
// deleteMany where count 0 is success. Reads pass through the repo untouched —
// tombstone filtering lives in the queries (Shared Pattern 7), never in the client.

const NOT_FOUND_MESSAGE = "Listing not found.";

/** POST /api/favorites/:slug — resolve the slug (404 parity) then the idempotent save. */
export async function saveBySlug(userId: string, slug: string): Promise<void> {
  const listing = await resolveFavoriteSlug(slug);
  if (!listing) {
    throw new AppError(404, "NOT_FOUND", NOT_FOUND_MESSAGE);
  }
  await saveFavorite(userId, listing.id);
}

/** DELETE /api/favorites/:slug — resolve the slug (404 parity) then the idempotent unsave. */
export async function unsaveBySlug(
  userId: string,
  slug: string,
): Promise<void> {
  const listing = await resolveFavoriteSlug(slug);
  if (!listing) {
    throw new AppError(404, "NOT_FOUND", NOT_FOUND_MESSAGE);
  }
  await unsaveFavorite(userId, listing.id);
}

/** GET /api/favorites — the saved-page join (current status + savedAt, tombstones dropped). */
export function list(userId: string): Promise<SavedListing[]> {
  return listFavorites(userId);
}

/** GET /api/favorites/ids — the light slug snapshot the hearts pre-check (04-05). */
export function listSlugs(userId: string): Promise<string[]> {
  return listFavoriteSlugs(userId);
}
