import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../lib/prisma";
import {
  listFavoriteSlugs,
  listFavorites,
  saveFavorite,
  unsaveFavorite,
} from "../repositories/favorite.repo";
import * as favoriteService from "../services/favorite.service";

// The favorites DB suite (FAV-01/02, 04-02) — the executable proof of the server-half
// semantics against the REAL Neon dev branch: idempotent toggles (P2002-as-success /
// deleteMany count 0), the tombstone-aware saved join carrying the CURRENT status, the
// most-recently-saved ordering with its id tiebreak, and the concurrent double-save
// race collapsing to exactly one row. Idioms copied from foundation.db.test.ts:
// a unique suffix per run, a GUARDED afterAll cleanup (01-REVIEW CRITICAL CR-01 —
// a failed beforeAll must never wipe the shared dev branch), and real-write
// assertions. The saver user is unique per run, so listFavorites/listFavoriteSlugs
// payloads are exactly this suite's rows — no parallel-suite filtering needed.
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const sellerEmail = `favorites-seller-${suffix}@lnmiit.ac.in`;
const saverEmail = `favorites-saver-${suffix}@lnmiit.ac.in`;
let sellerId: string;
let saverId: string;

// Fixture map — one seller owns every listing, the saver favorites a cross-section
// covering every non-AVAILABLE status plus the tombstone (per-row overrides, the
// listings.db.test.ts multi-listing pattern).
let keep: { id: string; slug: string }; // AVAILABLE — the plain double-save target
let reserved: { id: string; slug: string }; // RESERVED — the concurrent-save target
let sold: { id: string; slug: string }; // AVAILABLE at create — flipped to SOLD mid-test (case 5)
let archived: { id: string; slug: string }; // ARCHIVED — the unsave-idempotency target
let tomb: { id: string; slug: string }; // tombstoned via deletedAt — the 404/drop fixture
let orderA: { id: string; slug: string }; // ordering case
let orderB: { id: string; slug: string };
let orderC: { id: string; slug: string };

interface FixtureOverrides {
  status?: "AVAILABLE" | "RESERVED" | "SOLD" | "ARCHIVED";
  deletedAt?: Date;
}

async function createListing(
  name: string,
  overrides: FixtureOverrides = {},
): Promise<{ id: string; slug: string }> {
  const slug = `${name}-${suffix}`;
  return prisma.listing.create({
    data: {
      sellerId: sellerId!,
      slug,
      title: `${name} listing`,
      description: `Created by favorites.db.test.ts (${name})`,
      category: "MISC",
      price: 100_000,
      condition: "GOOD",
      hostel: "GH",
      status: overrides.status ?? "AVAILABLE",
      deletedAt: overrides.deletedAt,
      images: {
        create: [{ publicId: `listings/fav-${name}-${suffix}`, sortOrder: 0 }],
      },
    },
    select: { id: true, slug: true },
  });
}

/** Live Favorite rows the saver holds for one listing. */
function countFavorites(listingId: string) {
  return prisma.favorite.count({ where: { userId: saverId!, listingId } });
}

/** Forces a Favorite row's saved-at clock (the ordering case staggers it). */
function setSavedAt(listingId: string, createdAt: Date) {
  return prisma.favorite.update({
    where: { userId_listingId: { userId: saverId!, listingId } },
    data: { createdAt },
  });
}

beforeAll(async () => {
  const seller = await prisma.user.create({
    data: { email: sellerEmail },
    select: { id: true },
  });
  sellerId = seller.id;
  const saver = await prisma.user.create({
    data: { email: saverEmail },
    select: { id: true },
  });
  saverId = saver.id;

  keep = await createListing("keep");
  reserved = await createListing("reserved", { status: "RESERVED" });
  sold = await createListing("sold"); // AVAILABLE now — SOLD mid-test (case 5)
  archived = await createListing("archived", { status: "ARCHIVED" });
  tomb = await createListing("tomb", { deletedAt: new Date() });
  orderA = await createListing("order-a");
  orderB = await createListing("order-b");
  orderC = await createListing("order-c");
});

afterAll(async () => {
  // Cleanup guard (01-REVIEW CRITICAL CR-01, copied verbatim): a failed beforeAll
  // leaves the ids unset — Prisma deleteMany ignores `undefined` filters, so an
  // unguarded cleanup here would wipe every User+Listing row on the shared Neon
  // dev branch. Favorites go FIRST (they would cascade from the user/listing
  // deletes anyway — the order is verified regardless of the cascade).
  if (saverId) {
    await prisma.favorite.deleteMany({ where: { userId: saverId } });
  }
  if (sellerId) {
    await prisma.listing.deleteMany({ where: { sellerId } });
  }
  const userIds = [sellerId, saverId].filter((id) => typeof id === "string");
  if (userIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await prisma.$disconnect();
});

describe("FAV-01 — idempotent toggles", () => {
  it("save creates exactly ONE row; re-saving raises no error and STILL leaves one row (P2002 swallow)", async () => {
    await saveFavorite(saverId!, keep.id);
    expect(await countFavorites(keep.id)).toBe(1);

    // The double-save: P2002 is already-saved = success semantics — no throw.
    await saveFavorite(saverId!, keep.id);
    expect(await countFavorites(keep.id)).toBe(1); // the @@unique backstop holds

    // The backstop itself: a RAW duplicate insert rejects P2002 — the constraint the
    // repo's swallow rides (foundation.db.test.ts P2002 idiom).
    await expect(
      prisma.favorite.create({
        data: { userId: saverId!, listingId: keep.id },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("concurrent double-save via Promise.allSettled collapses to exactly one row with no surfaced rejection (FAV-01 concurrency probe)", async () => {
    const results = await Promise.allSettled([
      saveFavorite(saverId!, reserved.id),
      saveFavorite(saverId!, reserved.id),
    ]);
    // Both settle fulfilled: the loser's P2002 is swallowed inside the repo —
    // the unique constraint is the serialization point, no transaction needed.
    for (const result of results) {
      expect(result.status).toBe("fulfilled");
    }
    expect(await countFavorites(reserved.id)).toBe(1);
  });

  it("unsave removes the row; un-saving again raises no error (deleteMany count 0 is success)", async () => {
    await saveFavorite(saverId!, archived.id);
    expect(await countFavorites(archived.id)).toBe(1);

    const first = await unsaveFavorite(saverId!, archived.id);
    expect(first.count).toBe(1);
    expect(await countFavorites(archived.id)).toBe(0);

    // The double-unsave: count 0 — idempotent, never an error.
    const second = await unsaveFavorite(saverId!, archived.id);
    expect(second.count).toBe(0);
  });

  it("saveBySlug/unsaveBySlug answer 404 NOT_FOUND for BOTH a missing and a tombstoned slug — no existence leak", async () => {
    const missing = `no-such-slug-${suffix}`;
    // Missing and tombstoned parity, both directions (T-04-03):
    for (const slug of [missing, tomb.slug]) {
      await expect(
        favoriteService.saveBySlug(saverId!, slug),
      ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
      await expect(
        favoriteService.unsaveBySlug(saverId!, slug),
      ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
    }
    // No row was created by any failed attempt.
    expect(await countFavorites(tomb.id)).toBe(0);

    // The service happy path through the slug: keep is already saved (case 1) —
    // the idempotent contract holds through the slug-keyed layer too.
    await favoriteService.saveBySlug(saverId!, keep.slug);
    expect(await countFavorites(keep.id)).toBe(1);
  });
});

describe("FAV-02 — the saved-page read", () => {
  beforeAll(async () => {
    await saveFavorite(saverId!, keep.id); // already saved — idempotent no-op
    await saveFavorite(saverId!, reserved.id); // already saved — idempotent no-op
    await saveFavorite(saverId!, sold.id);
    await saveFavorite(saverId!, tomb.id); // the tombstoned favorite — must drop server-side
  });

  it("drops the tombstoned favorite entirely; keeps a favorite flipped to SOLD with its CURRENT status; every item carries savedAt", async () => {
    // Mid-test flip: the saved page reads the listing's CURRENT status, never the
    // status at save time (the literal FAV-02 — sold/archived favorites stay listed).
    const flipped = await prisma.listing.updateMany({
      where: { id: sold.id, status: "AVAILABLE" },
      data: { status: "SOLD" },
    });
    expect(flipped.count).toBe(1);

    const items = await listFavorites(saverId!);
    const bySlug = new Map(items.map((item) => [item.slug, item]));
    // Tombstone join: the deletedAt filter drops the ghost server-side (UI-SPEC S6.5).
    expect(bySlug.has(tomb.slug)).toBe(false);
    // Non-AVAILABLE favorites stay listed, stamped with the CURRENT status.
    expect(bySlug.get(sold.slug)?.status).toBe("SOLD");
    expect(bySlug.get(reserved.slug)?.status).toBe("RESERVED");
    expect(bySlug.get(keep.slug)?.status).toBe("AVAILABLE");
    expect(items).toHaveLength(3);
    // Projection completeness: savedAt is real ISO and the cover maps from the images.
    for (const item of items) {
      expect(typeof item.savedAt).toBe("string");
      expect(Number.isNaN(Date.parse(item.savedAt))).toBe(false);
    }
    expect(bySlug.get(keep.slug)?.coverPublicId).toBe(
      `listings/fav-keep-${suffix}`,
    );
  });

  it("orders most-recently-saved first; equal saved-at timestamps keep ONE deterministic id-DESC order", async () => {
    // Three saves staggered to DISTINCT createdAt via explicit updates — sequential
    // creates can land identical Neon clock values, so the clock is forced. The
    // ordering assertions run over the ORDER SLUGS' relative positions in the full
    // payload (the FAV-02 beforeAll legitimately saved other fixtures too).
    const orderSlugs = new Set([orderA.slug, orderB.slug, orderC.slug]);
    const orderPositions = (rows: { slug: string }[]) =>
      rows.map((item) => item.slug).filter((slug) => orderSlugs.has(slug));

    await saveFavorite(saverId!, orderA.id);
    await saveFavorite(saverId!, orderB.id);
    await saveFavorite(saverId!, orderC.id);
    const base = Date.now();
    await setSavedAt(orderA.id, new Date(base - 2000));
    await setSavedAt(orderB.id, new Date(base - 1000));
    await setSavedAt(orderC.id, new Date(base));
    expect(orderPositions(await listFavorites(saverId!))).toEqual([
      orderC.slug,
      orderB.slug,
      orderA.slug,
    ]);

    // The id tiebreak: two favorites forced to IDENTICAL createdAt keep one stable
    // order — the larger favorite id first (dynamically resolved, the listings.db
    // tie-pair idiom; cuid creation order is not assumed).
    const shared = new Date(base + 5000);
    await setSavedAt(orderA.id, shared);
    await setSavedAt(orderB.id, shared);
    const tieSlugs = orderPositions(await listFavorites(saverId!));
    const tieRows = await prisma.favorite.findMany({
      where: { userId: saverId!, listingId: { in: [orderA.id, orderB.id] } },
      select: { listingId: true, id: true },
    });
    const idByListing = new Map(tieRows.map((row) => [row.listingId, row.id]));
    const idA = idByListing.get(orderA.id)!;
    const idB = idByListing.get(orderB.id)!;
    expect(idA).not.toBe(idB);
    const biggerFirst = idA > idB ? orderA.slug : orderB.slug;
    const smallerFirst = idA > idB ? orderB.slug : orderA.slug;
    expect(tieSlugs.slice(0, 2)).toEqual([biggerFirst, smallerFirst]);
    expect(tieSlugs[2]).toBe(orderC.slug); // older saved-at row trails the tie pair
  });

  it("listFavoriteSlugs excludes the tombstoned listing's slug and includes the rest", async () => {
    const slugs = await listFavoriteSlugs(saverId!);
    expect(slugs).not.toContain(tomb.slug);
    expect(slugs).toEqual(
      expect.arrayContaining([keep.slug, reserved.slug, sold.slug]),
    );
  });

  it("projects imageCount = the listing's image count on saved items (UI-01, 10-UI-SPEC wire extension)", async () => {
    const items = await listFavorites(saverId!);
    const bySlug = new Map(items.map((item) => [item.slug, item]));
    // Server-derived truth: the saved card's count mirrors the joined ListingImage
    // relation (each fixture creates exactly one image — the DB count is the oracle).
    const keepCount = await prisma.listingImage.count({
      where: { listingId: keep.id },
    });
    expect(keepCount).toBe(1);
    expect(bySlug.get(keep.slug)?.imageCount).toBe(keepCount);
    expect(bySlug.get(sold.slug)?.imageCount).toBe(
      await prisma.listingImage.count({ where: { listingId: sold.id } }),
    );
  });
});
