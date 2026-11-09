import { Prisma } from "../generated/prisma/client";
import type { SavedListing } from "@lnm/shared";
import { prisma } from "../lib/prisma";

// Favorite data access (FAV-01/02, 04-02): thin Prisma wrappers in the
// refreshToken.repo.ts house style — no business logic, every write designed for
// idempotency. The double-save backstop is the schema's @@unique([userId, listingId]):
// saveFavorite SWALLOWS P2002 (already saved = success semantics) and rethrows
// everything else, so the errorHandler's P2002→409 mapping never fires for favorites —
// the unique constraint is the serialization point and NO transaction is needed.
// unsaveFavorite is deleteMany — count 0 (never saved) is a successful no-op.
// TOMBSTONE DISCIPLINE (Shared Pattern 7): deletedAt IS NULL is the visibility
// predicate on every read that joins Listing — tombstoned favorites drop out of the
// saved page SERVER-side (no ghost cards are possible) and a tombstoned slug resolves
// to nothing, answering 404 exactly like a missing one (no existence leak).
// Every read is keyed on the session user's id — rows of other users are unreachable.

/** Slug → live listing id (FAV-01): tombstoned = missing (404 parity, T-04-03). */
export async function resolveFavoriteSlug(slug: string) {
  return prisma.listing.findFirst({
    where: { slug, deletedAt: null },
    select: { id: true },
  });
}

/**
 * Idempotent save (FAV-01): a plain create whose P2002 — the @@unique backstop catching
 * a repeated OR concurrent double-save — collapses to success semantics. Any other
 * failure (including other Prisma errors) rethrows untouched.
 */
export async function saveFavorite(
  userId: string,
  listingId: string,
): Promise<void> {
  try {
    await prisma.favorite.create({ data: { userId, listingId } });
  } catch (e) {
    if (!(
      e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002"
    )) {
      throw e;
    }
  }
}

/** Idempotent unsave (FAV-01): deleteMany — a count of 0 is success, never an error. */
export async function unsaveFavorite(userId: string, listingId: string) {
  return prisma.favorite.deleteMany({ where: { userId, listingId } });
}

/**
 * The saved-page read (FAV-02): the user's favorites, most-recently-saved first
 * (favorite.createdAt DESC with the id tiebreak — one stable order even under equal
 * timestamps), each joined to its listing + ordered images. Rows whose listing is
 * tombstoned are filtered out HERE, server-side (UI-SPEC S6.5 — the tombstone join),
 * and the projection maps each surviving row into the savedListing shape (card fields
 * + CURRENT status + savedAt) — this repo function is the single mapping point.
 */
export async function listFavorites(userId: string): Promise<SavedListing[]> {
  const rows = await prisma.favorite.findMany({
    where: { userId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include: {
      listing: {
        include: { images: { orderBy: { sortOrder: "asc" } } },
      },
    },
  });
  return rows
    .filter((row) => row.listing.deletedAt === null)
    .map((row) => ({
      slug: row.listing.slug,
      title: row.listing.title,
      price: row.listing.price,
      condition: row.listing.condition,
      negotiable: row.listing.negotiable,
      hostel: row.listing.hostel,
      coverPublicId: row.listing.images[0]?.publicId ?? null,
      createdAt: row.listing.createdAt.toISOString(),
      // UI-01 (10-UI-SPEC §The One Sanctioned Wire Extension): the saved page's cards
      // carry the same display-only photo count the feed cards do — the joined images
      // relation's length (server-derived); a 0-image row omits the field (min(1)).
      ...(row.listing.images.length > 0
        ? { imageCount: row.listing.images.length }
        : {}),
      status: row.listing.status, // the CURRENT status — SOLD/ARCHIVED favorites stay listed (FAV-02 literal)
      savedAt: row.createdAt.toISOString(),
    }));
}

/**
 * The light ids snapshot (FAV-02): the user's non-tombstoned favorites' slugs — the one
 * query the feed/detail hearts pre-check (04-05 wires it into ListingCard).
 */
export async function listFavoriteSlugs(userId: string): Promise<string[]> {
  const rows = await prisma.favorite.findMany({
    where: { userId, listing: { deletedAt: null } },
    select: { listing: { select: { slug: true } } },
  });
  return rows.map((row) => row.listing.slug);
}
