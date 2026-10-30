import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../lib/prisma";

// The skeleton's REAL write + read (SC2) and the Phase 4 state machine's foundation
// proof: the partial unique index listings_slug_active_key (ON Listing(slug) WHERE
// "deletedAt" IS NULL) enforces at most one non-deleted listing per slug, and a
// soft-deleted row releases its slug.
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const email = `foundation-test-${suffix}@lnmiit.ac.in`;
const slug = `foundation-slug-${suffix}`;
let sellerId: string;
let firstListingId: string;

function createListing(): Promise<{ id: string }> {
  return prisma.listing.create({
    data: {
      sellerId,
      slug,
      price: 1234500, // integer paise
      condition: "GOOD",
      hostel: "BH1",
      category: "MISC", // PG enum since 03-01 (the pre-enum free-text "test" value is gone)
      title: "Foundation test listing",
      description: "Created by foundation.db.test.ts",
    },
    select: { id: true },
  });
}

beforeAll(async () => {
  const user = await prisma.user.create({
    data: { email },
    select: { id: true },
  });
  sellerId = user.id;
});

afterAll(async () => {
  // Cleanup guard (01-REVIEW CRITICAL CR-01): a failed beforeAll leaves sellerId
  // unset — Prisma deleteMany ignores `undefined` filters, so an unguarded cleanup
  // here would wipe every User+Listing row on the shared Neon dev branch.
  if (!sellerId) return;
  await prisma.listing.deleteMany({ where: { sellerId } });
  await prisma.user.deleteMany({ where: { id: sellerId } });
  await prisma.$disconnect();
});

describe("foundation schema slice", () => {
  it("writes and reads back a User + Listing with schema defaults applied", async () => {
    const created = await createListing();
    firstListingId = created.id;
    // Read back by slug (including the seller relation). Note: findFirst, not
    // findUnique — slug uniqueness is owned by the partial SQL index, deliberately
    // NOT declared @unique in the Prisma schema, so Prisma does not expose it as a
    // unique where-input.
    const read = await prisma.listing.findFirst({
      where: { slug },
      include: { seller: true },
    });
    expect(read).not.toBeNull();
    expect(read?.id).toBe(firstListingId);
    expect(read?.price).toBe(1234500);
    expect(read?.condition).toBe("GOOD");
    expect(read?.status).toBe("AVAILABLE"); // schema default
    expect(read?.seller.email).toBe(email);
  });

  it("proves the listings_slug_active_key partial index via pg_indexes: same slug rejected while active, allowed after soft delete", async () => {
    // Second active row with the SAME slug while the first is non-deleted → P2002.
    await expect(createListing()).rejects.toMatchObject({ code: "P2002" });

    // Soft-delete the first row — the WHERE "deletedAt" IS NULL predicate releases the slug.
    const softDeleted = await prisma.listing.updateMany({
      where: { id: firstListingId },
      data: { deletedAt: new Date() },
    });
    expect(softDeleted.count).toBe(1);

    // Third listing with the same slug now SUCCEEDS.
    const third = await createListing();
    expect(third.id).not.toBe(firstListingId);
  });

  it("has exactly one listings_slug_active_key index in pg_indexes", async () => {
    const rows = await prisma.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM pg_indexes WHERE indexname = 'listings_slug_active_key'
    `;
    expect(Number(rows[0].count)).toBe(1);
  });
});
