import { randomBytes } from "node:crypto";
import type { ListingCreate, ListingStatus, ListingUpdate } from "@lnm/shared";
import { AppError } from "../api/middleware/appError";
import { limitListingCreate, limitRelist } from "../api/middleware/rateLimit";
// The configured Cloudinary singleton (04-03 Task 1, L-1 fix): the direct
// `import { v2 as cloudinary } from "cloudinary"` ran UNCONFIGURED (auto-config reads
// only CLOUDINARY_URL, absent here) — this import routes every destroy call through the
// explicit env-key config, repairing the silently-failing image-diff destroy path.
import { cloudinary } from "../config/cloudinary";
import { prisma } from "../lib/prisma";
import { getListingBySlug } from "../repositories/listing.repo";

// Listing service (LIST-01/02/03, 03-05; LIST-05/06 status lifecycle, 04-01): every
// mutation is OWNERSHIP-KEYED — the sellerId rides inside the Prisma WHERE clause
// (never a post-fetch check, T-03-04), and identity arrives from the route's req.user.id
// parameter, never the request body (T-02-14). Foreign, tombstoned, and missing targets
// all answer the same 404 NOT_FOUND — no existence leak (T-03-06).
// Slug discipline (Pitfall 8): slugify(title) + 8-char crypto random suffix, retried
// up to 3 times against an existence check, then 409 CONFLICT; P2002 remains the race
// safety net (errorHandler maps it to 409). Edit NEVER regenerates the slug. Deletes
// are tombstones only — Cloudinary assets are kept (the partial index releases the
// slug, proven by foundation.db.test.ts). Image-diff destruction happens AFTER the DB
// transaction commits, best-effort (Pitfall 7 — a failed save never loses live images).
// Rate limits are invoked HERE, in the service, before the write (the otp.service
// call-site rule — rate limits never live in routes): the D-07 posting cap and the
// D-03 relist gate (limitRelist on the ARCHIVED→AVAILABLE edge).
// Status lifecycle (04-01, D-03): transitions go through the TRANSITIONS table and ONE
// atomic conditional updateMany whose WHERE carries { id, sellerId, status: FROM } —
// the WHERE IS the correctness backstop (LIST-06); the pre-write read is advisory UX
// shaping only. Every status write stamps statusChangedAt (the truthful 7-day RESERVED
// clock, D-02 — edits touch updatedAt but never statusChangedAt). expiresAt policy
// (Pitfall 2 / anti-bump): set at create (LISTING_TTL_DAYS), NEVER refreshed by edits,
// reset ONLY by the relist edge.

const SLUG_BASE_MAX = 60; // slugified title cap before the 8-char suffix
const SLUG_ATTEMPTS = 3;
const MAX_IMAGES = 8;
const IMAGE_PUBLIC_ID_PATTERN = /^listings\/[A-Za-z0-9_-]+$/; // the 03-04 signed scope
const NOT_FOUND_MESSAGE = "Listing not found.";
/** Listing TTL (FEATURES.md "≤ 30–45 days"): the WORK-02 archive sweep horizon. */
const LISTING_TTL_DAYS = 30;
const TTL_MS = LISTING_TTL_DAYS * 86_400_000;

/**
 * The D-03 transition table — target → the statuses a transition may start FROM.
 * "Everything reopens": RESERVED←AVAILABLE; SOLD←{AVAILABLE,RESERVED};
 * AVAILABLE←{RESERVED (manual un-reserve + the D-02 sweep), SOLD (undo a mis-mark),
 * ARCHIVED (relist — rate-limited)}; ARCHIVED←SOLD (declutter). An edge not in the
 * table, or a current status not in the target's fromSet, is an invalid edge → 409.
 */
const TRANSITIONS: Record<ListingStatus, ListingStatus[]> = {
  RESERVED: ["AVAILABLE"],
  SOLD: ["AVAILABLE", "RESERVED"],
  AVAILABLE: ["RESERVED", "SOLD", "ARCHIVED"],
  ARCHIVED: ["SOLD"],
};

/** The one conflict message shape — always names the listing's CURRENT status. Exported
 * so Phase 5's chat/offer gates (D-04) speak the identical 409 copy (05-01). */
export function conflictMessage(status: string): string {
  return `That didn't go through — the listing is currently ${status.toLowerCase()}.`;
}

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
        // WORK-02 expiry policy (Pitfall 2): create stamps the 30d TTL — without this
        // the archive sweep's WHERE expiresAt < now matches nothing, ever.
        expiresAt: new Date(Date.now() + TTL_MS),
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
 * LIST-02 edit (D-04, 04-01): ONE transaction — find by slug (missing/tombstoned →
 * 404), the advisory SOLD guard (edits after SOLD are rejected 409; RESERVED adds NO
 * restriction — the reserved buyer renegotiates in person), the ownership-keyed
 * updateMany whose WHERE ALSO carries `status: { not: "SOLD" }` — the read shapes UX
 * only, the WHERE is the D-04 backstop (a concurrent SOLD transition loses the race
 * as 0 rows → re-read → the same 409; a foreign listing affects 0 rows → the same
 * 404, never 403), then the
 * simplest correct image diff: replace ALL ListingImage rows to match the submitted
 * ordered list (sortOrder = index of the NEW list). The slug is NEVER regenerated
 * (Pitfall 8). Edits NEVER refresh expiresAt (anti-bump — editing must never become a
 * free bump) and NEVER touch statusChangedAt (the D-02 RESERVED clock stays truthful).
 * AFTER the transaction commits, removed Cloudinary assets are destroyed best-effort
 * OUTSIDE the transaction (Pitfall 7) — and only when no OTHER ListingImage row still
 * references them (the purge sweep's referenced-set discipline, H-01). A failed save
 * must never lose live images, and a failed destroy must never fail the request —
 * both log-and-continue. Returns the re-read detail (isOwner true for the caller).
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
    // D-04 guard (roadmap criterion 1): SOLD listings are frozen — a seller who
    // mis-marked SOLD un-sells first (SOLD→AVAILABLE), then edits. RESERVED is
    // deliberately unrestricted: the reserved buyer renegotiates in person anyway.
    if (existing.status === "SOLD") {
      throw new AppError(409, "CONFLICT", "Sold listings can't be edited.");
    }
    // Ownership AND the D-04 guard IN the WHERE (T-03-04 + Pitfall 3): the SOLD
    // read above is advisory UX shaping only — a concurrent transitionListing to
    // SOLD can commit between this read and the write, so `status: { not: "SOLD" }`
    // makes the check and the write one atomic statement (the same seam the
    // transition path uses: the WHERE is the backstop). A foreign listing still
    // updates 0 rows — the transaction rolls back untouched and the caller gets
    // the same 404 NOT_FOUND (never 403).
    const updated = await tx.listing.updateMany({
      where: {
        id: existing.id,
        sellerId: userId,
        status: { not: "SOLD" },
      },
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
      // Disambiguate the two 0-row causes: foreign/missing → the 404, a row
      // that raced into SOLD between the read and the write → the D-04 409.
      const nowRow = await tx.listing.findFirst({
        where: { id: existing.id, sellerId: userId },
        select: { status: true },
      });
      if (nowRow?.status === "SOLD") {
        throw new AppError(409, "CONFLICT", "Sold listings can't be edited.");
      }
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
  // T-04-04 referenced-set discipline (04-review H-01): a removed publicId is
  // destroyed ONLY when no ListingImage row anywhere still references it — the
  // purge sweep's query shape (NO owner filter, NO deletedAt filter), because
  // the transaction above already dropped THIS listing's removed rows: any row
  // left holding the id belongs to ANOTHER listing. Public ids are public (they
  // ride the delivery URLs), so upload ownership can never clear a destroy —
  // the referenced-set subtraction closes both the accidental same-user
  // duplicate case and the malicious foreign-attach case.
  if (removedPublicIds.length > 0) {
    const stillReferenced = new Set(
      (
        await prisma.listingImage.findMany({
          where: { publicId: { in: removedPublicIds } },
          select: { publicId: true },
        })
      ).map((row) => row.publicId),
    );
    removedPublicIds = removedPublicIds.filter(
      (publicId) => !stillReferenced.has(publicId),
    );
  }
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

/**
 * LIST-05/06 (04-01, D-03): the seller-driven status transition — the ONLY status
 * writer besides the 04-01 sweep flips (archiveExpired/unreserveStale in listing.repo).
 *
 * Correctness architecture (Pitfall 3): the opening read is ADVISORY ONLY — it shapes
 * the UX (which edge the seller wants, the relist gate, a friendly 404) and is NEVER
 * the correctness check. The entire atomicity story is the ONE conditional updateMany
 * whose WHERE carries { id, sellerId, status: FROM }: a single UPDATE statement
 * serializes on the Postgres row lock under read-committed, so of two concurrent
 * transitions (seller-vs-seller, or the D-01 sweep-vs-seller race) exactly one matches
 * the FROM status and moves count 1 — the other matches 0 rows and re-reads the CURRENT
 * status into its 409. There is deliberately NO transaction and NO extra index: status
 * is one column on one row, so the WHERE guard IS the backstop (Research Pattern 1 —
 * the Phase 1 partial-unique-index pattern scopes to Phase 5's Offer table, not here).
 *
 * Edge rules (D-03): an edge outside TRANSITIONS, or a current status not in the
 * target's fromSet, is invalid → 409 CONFLICT naming the CURRENT status (one message
 * for never-legal and no-longer-possible edges alike — server copy is verbatim UI
 * text). The relist edge (ARCHIVED→AVAILABLE) passes limitRelist BEFORE the write
 * (service call-site rule — D-03 anti-bump cap, T-04-02) and resets expiresAt to
 * LISTING_TTL_DAYS from now; every other edge (and every edit, D-04) leaves expiresAt
 * untouched. Every flip stamps statusChangedAt — the truthful 7-day RESERVED clock
 * (D-02) that D-04 edits can never pollute.
 *
 * Ownership stays IN the WHERE (T-04-01, T-03-04 precedent): a foreign seller's
 * advisory read finds nothing and answers 404 NOT_FOUND — same parity as
 * missing/tombstoned slugs, no existence leak. On success the response body is the
 * re-read detail (server truth — the client never derives the new status locally).
 */
export async function transitionListing(
  userId: string,
  slug: string,
  target: ListingStatus,
) {
  // Advisory read: shapes the error/gate UX only — never the correctness check.
  const current = await prisma.listing.findFirst({
    where: { slug, sellerId: userId, deletedAt: null },
    select: { id: true, status: true },
  });
  if (!current) {
    throw new AppError(404, "NOT_FOUND", NOT_FOUND_MESSAGE);
  }

  // Invalid edge (never-legal, e.g. AVAILABLE→ARCHIVED) AND no-longer-possible edges
  // land here — one message, always naming the CURRENT status (D-03 / UI-SPEC).
  const fromSet = TRANSITIONS[target];
  if (!fromSet || !fromSet.includes(current.status)) {
    throw new AppError(409, "CONFLICT", conflictMessage(current.status));
  }

  // D-03 relist gate: the ARCHIVED→AVAILABLE edge is the only reopen from the archive
  // — rate-limit it BEFORE the write (the table check above guarantees target is
  // AVAILABLE whenever current is ARCHIVED here).
  const relisting = current.status === "ARCHIVED";
  if (relisting) {
    await limitRelist(userId);
  }

  // THE atomic write (LIST-06): one conditional UPDATE — the WHERE is the backstop.
  const moved = await prisma.listing.updateMany({
    where: { id: current.id, sellerId: userId, status: current.status },
    data: {
      status: target,
      statusChangedAt: new Date(),
      ...(relisting ? { expiresAt: new Date(Date.now() + TTL_MS) } : {}),
    },
  });
  if (moved.count === 0) {
    // Lost the race (a concurrent seller transition or a sweep flip moved it first).
    // Re-read the CURRENT status so the conflict names reality, not the stale read.
    const now_ = await prisma.listing.findFirst({
      where: { id: current.id },
      select: { status: true },
    });
    throw new AppError(
      409,
      "CONFLICT",
      conflictMessage(now_?.status ?? "unavailable"),
    );
  }

  // Server truth is the response body — the caller re-renders from this, never from
  // the requested target (no optimistic status flip, client anti-pattern).
  return getListingBySlug(slug, userId);
}
