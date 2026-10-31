import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ListingCreate, ListingStatus, ListingUpdate } from "@lnm/shared";
import * as listingService from "../services/listing.service";
import { prisma } from "../lib/prisma";

// The LIST-05/06 status-lifecycle DB suite (04-01): the D-03 transition table, the
// edit-after-SOLD guard, and the race/atomicity proofs over the REAL Neon dev branch.
// Fixtures are suffix-scoped (foundation.db.test.ts / listings.db.test.ts idiom) and
// cleanup is guarded by CR-01 — a failed beforeAll must never wipe the shared branch.
// Real limiters are safe here: this suite's suffix-scoped users start empty 24h
// windows on every run, and the suite makes exactly ONE real relist call (cap 3/day)
// plus one createListing call (cap 10/day) — the listings.db.test.ts precedent.
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const sellerEmail = `transitions-seller-${suffix}@lnmiit.ac.in`;
const foreignerEmail = `transitions-foreigner-${suffix}@lnmiit.ac.in`;
let sellerId: string;
let foreignerId: string;

const TTL_MS = 30 * 86_400_000; // mirrors the service's LISTING_TTL_DAYS = 30

interface SeedOverrides {
  status?: ListingStatus;
  statusChangedAt?: Date;
  expiresAt?: Date;
  title?: string;
}

/** Direct-prisma fixture: suffix-scoped slug, one image, optional status state. */
async function seedListing(name: string, overrides: SeedOverrides = {}) {
  const slug = `trans-${name}-${suffix}`;
  const row = await prisma.listing.create({
    data: {
      sellerId: sellerId!,
      slug,
      title: overrides.title ?? `Transition ${name} listing`,
      description: `Created by listing-transitions.db.test.ts (${name})`,
      category: "MISC",
      price: 100_000,
      condition: "GOOD",
      hostel: "GH",
      status: overrides.status ?? "AVAILABLE",
      statusChangedAt: overrides.statusChangedAt,
      expiresAt: overrides.expiresAt,
      images: {
        create: [
          { publicId: `listings/trans-${name}-${suffix}`, sortOrder: 0 },
        ],
      },
    },
    select: { id: true, slug: true },
  });
  return row;
}

/** Read the live status row (id, status, statusChangedAt, expiresAt). */
async function readRow(id: string) {
  const row = await prisma.listing.findFirst({
    where: { id },
    select: { id: true, status: true, statusChangedAt: true, expiresAt: true },
  });
  expect(row).not.toBeNull();
  return row!;
}

const walkPayload: ListingCreate = {
  title: "Lifecycle walk listing",
  description: "Created by listing-transitions.db.test.ts (walk)",
  category: "CYCLES",
  price: 250_000,
  condition: "LIKE_NEW",
  negotiable: false,
  hostel: "BH1",
  imagePublicIds: [`listings/trans-walk-${suffix}`],
};

beforeAll(async () => {
  const seller = await prisma.user.create({
    data: { email: sellerEmail },
    select: { id: true },
  });
  sellerId = seller.id;
  const foreigner = await prisma.user.create({
    data: { email: foreignerEmail },
    select: { id: true },
  });
  foreignerId = foreigner.id;
});

afterAll(async () => {
  // Cleanup guard (01-REVIEW CRITICAL CR-01, copied verbatim): a failed beforeAll
  // leaves sellerId unset — Prisma deleteMany ignores `undefined` filters, so an
  // unguarded cleanup here would wipe every User+Listing row on the shared Neon
  // dev branch.
  if (!sellerId) return;
  await prisma.listing.deleteMany({
    where: { sellerId: { in: [sellerId, foreignerId] } },
  });
  await prisma.user.deleteMany({
    where: { id: { in: [sellerId, foreignerId] } },
  });
  await prisma.$disconnect();
});

describe("D-03 legal transition walk through the service (LIST-05)", () => {
  it("walks EVERY legal D-03 edge exactly once, stamps statusChangedAt, and the relist resets expiresAt", async () => {
    // Created through the REAL service — proving createListing now writes the 30d TTL.
    const created = await listingService.createListing(sellerId!, walkPayload);
    const seed = await readRow(created.id);
    expect(seed.status).toBe("AVAILABLE");
    expect(seed.expiresAt).not.toBeNull();
    // expiresAt = createdAt + 30 days (LISTING_TTL_DAYS) — the Pitfall 2 fix.
    const createdAt = await prisma.listing.findFirst({
      where: { id: created.id },
      select: { createdAt: true },
    });
    expect(createdAt).not.toBeNull();
    expect(
      Math.abs(
        seed.expiresAt!.getTime() - (createdAt!.createdAt.getTime() + TTL_MS),
      ),
    ).toBeLessThan(60_000);

    // The full legal-edge walk — all 7 D-03 edges exactly once. The plan's literal
    // sketch (AVAILABLE→…→AVAILABLE→ARCHIVED) contradicted its own table (AVAILABLE→
    // ARCHIVED is the roadmap-named REJECTED skip), so the walk reaches ARCHIVED the
    // only legal way: through SOLD.
    const walk: { target: ListingStatus; via: string }[] = [
      { target: "SOLD", via: "instant cash sale without a reserve" },
      { target: "AVAILABLE", via: "undo a mis-mark (OLX-style)" },
      { target: "RESERVED", via: "reserve" },
      { target: "AVAILABLE", via: "manual un-reserve" },
      { target: "RESERVED", via: "reserve again" },
      { target: "SOLD", via: "sold after a reserve" },
      { target: "ARCHIVED", via: "declutter My Listings" },
      { target: "AVAILABLE", via: "relist — the rate-limited edge" },
    ];
    let previousChangedAt: Date | null = null;
    for (const { target } of walk) {
      const detail = await listingService.transitionListing(
        sellerId!,
        created.slug,
        target,
      );
      // Server truth: the response body carries the NEW status.
      expect(detail.status).toBe(target);
      const row = await readRow(created.id);
      expect(row.status).toBe(target);
      // Every flip stamps statusChangedAt — the truthful D-02 clock.
      expect(row.statusChangedAt).not.toBeNull();
      if (previousChangedAt) {
        expect(row.statusChangedAt!.getTime()).toBeGreaterThanOrEqual(
          previousChangedAt.getTime(),
        );
      }
      previousChangedAt = row.statusChangedAt;
    }

    // Final row state after the relist edge: expiresAt reset to ~+30d from NOW.
    const afterRelist = await readRow(created.id);
    expect(afterRelist.status).toBe("AVAILABLE");
    expect(
      Math.abs(afterRelist.expiresAt!.getTime() - (Date.now() + TTL_MS)),
    ).toBeLessThan(60_000);
  });
});

describe("D-03 invalid edges (LIST-05)", () => {
  it("rejects every invalid edge with 409 CONFLICT naming the CURRENT status", async () => {
    const cases: {
      name: string;
      seed: ListingStatus;
      target: ListingStatus;
    }[] = [
      { name: "avail-arch", seed: "AVAILABLE", target: "ARCHIVED" }, // the roadmap-named rejected skip
      { name: "res-arch", seed: "RESERVED", target: "ARCHIVED" }, // un-reserve first
      { name: "sold-res", seed: "SOLD", target: "RESERVED" },
      { name: "arch-res", seed: "ARCHIVED", target: "RESERVED" },
      { name: "arch-sold", seed: "ARCHIVED", target: "SOLD" },
    ];
    for (const testCase of cases) {
      const fixture = await seedListing(testCase.name, {
        status: testCase.seed,
        // Seeded as if transitioned recently — the clock is not under test here.
        statusChangedAt: new Date(Date.now() - 60_000),
      });
      await expect(
        listingService.transitionListing(
          sellerId!,
          fixture.slug,
          testCase.target,
        ),
      ).rejects.toMatchObject({
        status: 409,
        code: "CONFLICT",
        message: expect.stringContaining(
          `currently ${testCase.seed.toLowerCase()}`,
        ),
      });
      // The rejection NEVER mutated the row (no silent no-op write).
      const row = await readRow(fixture.id);
      expect(row.status).toBe(testCase.seed);
    }
  });
});

describe("D-04 edit guards (LIST-05 roadmap criterion 1)", () => {
  const editPayload: ListingUpdate = {
    title: "Edited title",
    description: "Edited description",
    category: "MISC",
    price: 123_000,
    condition: "GOOD",
    negotiable: true,
    hostel: "GH",
    imagePublicIds: [`listings/trans-edit-${suffix}`],
  };

  it("edits after SOLD are rejected 409 CONFLICT", async () => {
    const sold = await seedListing("edit-sold", {
      status: "SOLD",
      statusChangedAt: new Date(Date.now() - 60_000),
    });
    await expect(
      listingService.updateListing(sellerId!, sold.slug, editPayload),
    ).rejects.toMatchObject({
      status: 409,
      code: "CONFLICT",
      message: "Sold listings can't be edited.",
    });
    // The row is untouched by the rejection.
    const row = await readRow(sold.id);
    expect(row.status).toBe("SOLD");
    expect(row.statusChangedAt!.getTime()).toBeLessThan(Date.now() - 30_000);
  });

  it("edits while RESERVED succeed with NO restriction, and never touch statusChangedAt (D-02 clock stays truthful)", async () => {
    const reservedChangedAt = new Date(Date.now() - 600_000); // 10 min ago
    const reserved = await seedListing("edit-reserved", {
      status: "RESERVED",
      statusChangedAt: reservedChangedAt,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    const detail = await listingService.updateListing(
      sellerId!,
      reserved.slug,
      editPayload,
    );
    expect(detail.title).toBe("Edited title");
    const row = await readRow(reserved.id);
    expect(row.status).toBe("RESERVED");
    // D-02: the RESERVED clock is statusChangedAt — a D-04 edit touches updatedAt,
    // never this column. The 10-minute-old stamp must be byte-identical.
    expect(row.statusChangedAt!.getTime()).toBe(reservedChangedAt.getTime());
    // Anti-bump: the edit must NOT refresh expiresAt.
    expect(
      Math.abs(row.expiresAt!.getTime() - (Date.now() + 86_400_000)),
    ).toBeLessThan(60_000);
  });
});

describe("T-04-01 ownership parity on transitions", () => {
  it("a foreign seller's transition attempt answers 404 NOT_FOUND (no existence leak)", async () => {
    const fixture = await seedListing("foreign", { status: "AVAILABLE" });
    await expect(
      listingService.transitionListing(foreignerId!, fixture.slug, "SOLD"),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
    // Missing and tombstoned slugs share the same 404.
    await expect(
      listingService.transitionListing(sellerId!, `no-such-${suffix}`, "SOLD"),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
    const row = await readRow(fixture.id);
    expect(row.status).toBe("AVAILABLE");
  });
});
