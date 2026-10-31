import { randomBytes } from "node:crypto";
import { v2 as cloudinary } from "cloudinary";
import type { ListingCreate, ListingUpdate } from "@lnm/shared";
import { AppError } from "../api/middleware/appError";
import { limitListingCreate } from "../api/middleware/rateLimit";
import { prisma } from "../lib/prisma";
import { getListingBySlug } from "../repositories/listing.repo";

// Listing service (LIST-01/02/03, 03-05): every mutation is OWNERSHIP-KEYED — the
// sellerId rides inside the Prisma WHERE clause (never a post-fetch check, T-03-04),
// and identity arrives from the route's req.user.id parameter, never the request body
// (T-02-14). Foreign, tombstoned, and missing targets all answer the same 404
// NOT_FOUND — no existence leak (T-03-06).
// Slug discipline (Pitfall 8): slugify(title) + 8-char crypto random suffix, retried
// up to 3 times against an existence check, then 409 CONFLICT; P2002 remains the race
// safety net (errorHandler maps it to 409). Edit NEVER regenerates the slug. Deletes
// are tombstones only — Cloudinary assets are kept (the partial index releases the
// slug, proven by foundation.db.test.ts). Image-diff destruction happens AFTER the DB
// transaction commits, best-effort (Pitfall 7 — a failed save never loses live images).
// The D-07 posting cap is invoked HERE, in the service, before the write (the
// otp.service call-site rule — rate limits never live in routes).

const SLUG_BASE_MAX = 60; // slugified title cap before the 8-char suffix
const SLUG_ATTEMPTS = 3;
const MAX_IMAGES = 8;
const IMAGE_PUBLIC_ID_PATTERN = /^listings\/[A-Za-z0-9_-]+$/; // the 03-04 signed scope
const NOT_FOUND_MESSAGE = "Listing not found.";

/**
 * slugify(title) + "-" + 8 hex chars (crypto CSPRNG — Do-Not-Hand-Roll): lowercased,
 * non-alphanum runs collapsed to single dashes, edge dashes trimmed, base capped at 60.
 * A schema-legal title with no alphanumerics (min(1) allows "!!!") falls back to
 * "listing" so the slug never degenerates to a bare suffix or a leading dash.
 */
export function generateSlug(title: string): string {
  const base =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, SLUG_BASE_MAX)
      .replace(/-+$/g, "") || "listing";
  return `${base}-${randomBytes(4).toString("hex")}`;
}

/** The existence check behind pickSlug — tombstoned rows release their slug. */
async function slugExists(candidate: string): Promise<boolean> {
  return (
    (await prisma.listing.findFirst({
      where: { slug: candidate, deletedAt: null },
      select: { id: true },
    })) !== null
  );
}

/**
 * Up to SLUG_ATTEMPTS candidates from the CSPRNG suffix; the first free one wins.
 * The existence check is an injectable parameter so the retry ladder is
 * deterministically unit-testable without P2002 mocking (plan Task 1).
 */
export async function pickSlug(
  title: string,
  existsFn: (candidate: string) => Promise<boolean> = slugExists,
): Promise<string> {
  for (let attempt = 0; attempt < SLUG_ATTEMPTS; attempt += 1) {
    const candidate = generateSlug(title);
    if (!(await existsFn(candidate))) {
      return candidate;
    }
  }
  throw new AppError(
    409,
    "CONFLICT",
    "Could not generate a unique link — try a different title.",
  );
}

/**
 * Server-side re-assertion of the signed upload scope (prohibition 1 / T-03-13): the
 * shared schema enforces the folder regex + 1..8 at the edge, but validation is never
 * client-side-only — the service re-checks so a direct caller cannot bypass it.
 * Duplicates are stripped preserving first-occurrence (pick) order.
 */
function assertImageScope(raw: readonly string[]): string[] {
  const deduped = [...new Set(raw)];
  if (deduped.length < 1 || deduped.length > MAX_IMAGES) {
    throw new AppError(
      422,
      "VALIDATION_ERROR",
      "A listing carries 1 to 8 images.",
    );
  }
  for (const publicId of deduped) {
    if (!IMAGE_PUBLIC_ID_PATTERN.test(publicId)) {
      throw new AppError(
        422,
        "VALIDATION_ERROR",
        "Image references outside the signed upload scope are not allowed.",
      );
    }
  }
  return deduped;
}

/**
 * LIST-01 create: the D-07 cap FIRST (service call-site rule), scoped images, then ONE
 * transaction writing the row + its ListingImage rows ordered by pick order
 * (sortOrder = array index — the minimum is the cover, D-06). Returns the created row;
 * the route composes the 201 detail via getListingBySlug. A concurrent create that
 * collides on the random suffix still hits P2002 → 409 (the race safety net).
 */
export async function createListing(userId: string, data: ListingCreate) {
  await limitListingCreate(userId);
  const imagePublicIds = assertImageScope(data.imagePublicIds);
  const slug = await pickSlug(data.title);
  return prisma.$transaction(async (tx) => {
    const created = await tx.listing.create({
      data: {
        sellerId: userId,
        slug,
        title: data.title,
        description: data.description,
        category: data.category,
        price: data.price,
        condition: data.condition,
        negotiable: data.negotiable,
        hostel: data.hostel,
      },
    });
    await tx.listingImage.createMany({
      data: imagePublicIds.map((publicId, index) => ({
        listingId: created.id,
        publicId,
        sortOrder: index,
      })),
    });
    return created;
  });
}

/**
 * LIST-02 edit (owner-only route this phase; the not-SOLD moot-guard arrives with
 * Phase 4's state machine): ONE transaction — find by slug (missing/tombstoned → 404),
 * ownership-keyed updateMany (a foreign listing affects 0 rows → the same 404, never
 * 403), then the simplest correct image diff: replace ALL ListingImage rows to match
 * the submitted ordered list (sortOrder = index of the NEW list). The slug is NEVER
 * regenerated (Pitfall 8). AFTER the transaction commits, removed Cloudinary assets
 * are destroyed best-effort OUTSIDE the transaction (Pitfall 7): a failed save must
 * never lose live images, and a failed destroy must never fail the request — both
 * log-and-continue. Returns the re-read detail (isOwner true for the caller).
 */
export async function updateListing(
  userId: string,
  slug: string,
  data: ListingUpdate,
) {
  const imagePublicIds = assertImageScope(data.imagePublicIds);
  const scopedSet = new Set(imagePublicIds);
  let removedPublicIds: string[] = [];

  await prisma.$transaction(async (tx) => {
    const existing = await tx.listing.findFirst({
      where: { slug, deletedAt: null },
      include: { images: { orderBy: { sortOrder: "asc" } } },
    });
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", NOT_FOUND_MESSAGE);
    }
    // Ownership IN the WHERE (T-03-04): a foreign listing updates 0 rows — the
    // transaction rolls back untouched and the caller gets the same 404 NOT_FOUND.
    const updated = await tx.listing.updateMany({
      where: { id: existing.id, sellerId: userId },
      data: {
        title: data.title,
        description: data.description,
        category: data.category,
        price: data.price,
        condition: data.condition,
        negotiable: data.negotiable,
        hostel: data.hostel,
      },
    });
    if (updated.count === 0) {
      throw new AppError(404, "NOT_FOUND", NOT_FOUND_MESSAGE);
    }
    // The image diff: full replacement to match the submitted ordered list — rows are
    // cheap, the ordering is the contract, and a partial in-place diff buys nothing.
    await tx.listingImage.deleteMany({ where: { listingId: existing.id } });
    await tx.listingImage.createMany({
      data: imagePublicIds.map((publicId, index) => ({
        listingId: existing.id,
        publicId,
        sortOrder: index,
      })),
    });
    removedPublicIds = existing.images
      .map((image) => image.publicId)
      .filter((publicId) => !scopedSet.has(publicId));
  });

  // Post-commit, best-effort asset destruction (Pitfall 7) — never propagated.
  for (const publicId of removedPublicIds) {
    try {
      await cloudinary.uploader.destroy(publicId);
    } catch (error) {
      console.error(
        "Cloudinary destroy failed (best-effort):",
        publicId,
        error,
      );
    }
  }

  return getListingBySlug(slug, userId);
}

/**
 * LIST-03 delete: the deletedAt tombstone with ownership IN the WHERE — count 0 means
 * foreign, tombstoned, or missing, and all answer the same 404 (idempotent by
 * construction: the second delete re-answers 404). Cloudinary assets are NEVER
 * destroyed (tombstone pattern) — Phase 4's WORK-03 orphan sweep owns cleanup.
 */
export async function deleteListing(
  userId: string,
  slug: string,
): Promise<void> {
  const deleted = await prisma.listing.updateMany({
    where: { slug, sellerId: userId, deletedAt: null },
    data: { deletedAt: new Date() },
  });
  if (deleted.count === 0) {
    throw new AppError(404, "NOT_FOUND", NOT_FOUND_MESSAGE);
  }
}
