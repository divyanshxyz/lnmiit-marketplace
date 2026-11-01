import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ListingCreate, ListingStatus, ListingUpdate } from "@lnm/shared";
import { archiveExpired, unreserveStale } from "../repositories/listing.repo";
import * as listingService from "../services/listing.service";
import { prisma } from "../lib/prisma";

// The L-1 fix (04-03) configured the Cloudinary SDK, which turned updateListing's
// post-commit image-diff destroy into a REAL network call. This suite proves the status
// machine over Neon ONLY — destroy behavior is owned by listings.routes.test.ts's
// cloudinary mock (and the live path by config/cloudinary.test.ts) — so the destroy seam
// is stubbed here to keep the file's sole external service Neon and its timing
// load-independent (the one-real-service-per-file rule).
vi.mock("cloudinary", () => ({
  v2: {
    config: vi.fn(),
    uploader: { destroy: vi.fn().mockResolvedValue({ result: "ok" }) },
  },
}));

// The LIST-05/06 status-lifecycle DB suite (04-01): the D-03 transition table, the
// edit-after-SOLD guard, and the race/atomicity proofs over the REAL Neon dev branch —
// including the roadmap's explicit LIST-06 CI criterion (two concurrent transitions →
// exactly one winner / one 409 loser) and the D-01 sweep-vs-seller race proof.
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

  it("a SOLD commit racing the edit's write is rejected 409 — the WHERE carries the guard, no check-then-write (04-review M-01)", async () => {
    // The exact race from the review, forced deterministically instead of left
    // to a Promise.allSettled coin flip (a loose race cannot distinguish the
    // legal edit-wins outcome from the bug): a holder transaction takes the row
    // lock FIRST, so the edit's advisory read sees the last COMMITTED status
    // (AVAILABLE) while its updateMany blocks behind the lock; the holder then
    // stamps SOLD — the same write transitionListing's updateMany makes — and
    // commits, and Postgres re-evaluates the edit's WHERE against the committed
    // SOLD row (EvalPlanQual). With the guard in the WHERE the edit matches 0
    // rows → re-read → the D-04 409; without it the edit would silently apply
    // onto the SOLD row.
    const fixture = await seedListing("race-edit-sold", {
      status: "AVAILABLE",
    });
    let lockHeld!: () => void;
    const lockHeldGate = new Promise<void>((resolve) => {
      lockHeld = resolve;
    });
    let releaseHolder!: () => void;
    const releaseGate = new Promise<void>((resolve) => {
      releaseHolder = resolve;
    });
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Listing" WHERE id = ${fixture.id} FOR UPDATE`;
      lockHeld(); // the row lock is held — the edit may start and block
      await releaseGate;
      await tx.listing.update({
        where: { id: fixture.id },
        data: { status: "SOLD", statusChangedAt: new Date() },
      });
    });
    await lockHeldGate;
    // Fire the edit WITHOUT awaiting it (its settlement needs the holder's
    // commit — awaiting here first would deadlock on the row lock).
    const editPromise = listingService
      .updateListing(sellerId!, fixture.slug, editPayload)
      .then(
        () => "fulfilled" as const,
        (error: unknown) => error,
      );
    // Give the edit's blocked write its moment behind the lock before the
    // holder stamps SOLD and commits (it cannot cause a false pass: every
    // interleaving answers 409 once the SOLD row is committed).
    await new Promise((resolve) => setTimeout(resolve, 200));
    releaseHolder();
    const editOutcome = await editPromise;
    await holder;
    expect(editOutcome).toMatchObject({
      status: 409,
      code: "CONFLICT",
      message: "Sold listings can't be edited.",
    });
    // The row is the transition's winner state — SOLD — and the edit never
    // landed: the title is the seeded original.
    const row = await readRow(fixture.id);
    expect(row.status).toBe("SOLD");
    const untouched = await prisma.listing.findFirst({
      where: { id: fixture.id },
      select: { title: true },
    });
    expect(untouched!.title).toBe("Transition race-edit-sold listing");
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

describe("LIST-06 concurrency: two racing seller transitions (roadmap CI criterion)", () => {
  it("two concurrent transitions on one listing produce exactly ONE winner and one 409 CONFLICT loser — no double-stamp", async () => {
    const fixture = await seedListing("race-seller", { status: "AVAILABLE" });
    // Both callers advisory-read AVAILABLE, then both issue the conditional UPDATE —
    // the row lock serializes them: exactly one matches status='AVAILABLE'.
    const results = await Promise.allSettled([
      listingService.transitionListing(sellerId!, fixture.slug, "SOLD"),
      listingService.transitionListing(sellerId!, fixture.slug, "RESERVED"),
    ]);
    const fulfilled = results.filter(
      (
        r,
      ): r is PromiseFulfilledResult<
        Awaited<ReturnType<typeof listingService.transitionListing>>
      > => r.status === "fulfilled",
    );
    const rejected = results.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    // The loser's rejection is the contract conflict — naming the winner's status.
    expect(rejected[0]!.reason).toMatchObject({
      status: 409,
      code: "CONFLICT",
    });
    // The DB row shows EXACTLY ONE applied target: the winner's detail status.
    const applied = fulfilled[0]!.value.status;
    const row = await readRow(fixture.id);
    expect(row.status).toBe(applied);
    expect(["SOLD", "RESERVED"]).toContain(row.status);
  });
});

describe("D-01 sweep-vs-seller race", () => {
  it("unreserveStale racing a seller transition serializes on the row lock — exactly one wins, the loser no-ops", async () => {
    const staleChangedAt = new Date(Date.now() - 8 * 86_400_000); // 8 days stale
    const fixture = await seedListing("race-sweep", {
      status: "RESERVED",
      statusChangedAt: staleChangedAt,
    });
    const now = new Date();
    const cutoff = new Date(now.getTime() - 7 * 86_400_000); // D-02's 7-day clock
    const [sweepResult, transitionResult] = await Promise.allSettled([
      unreserveStale(now, cutoff),
      listingService.transitionListing(sellerId!, fixture.slug, "SOLD"),
    ]);
    const row = await readRow(fixture.id);
    // The final status is EXACTLY one of the two winner outcomes — never both, never
    // a double-flip anomaly. Branch on the row (not the count: the sweep is global,
    // so its count can include foreign stale rows under exotic parallel runs).
    if (row.status === "AVAILABLE") {
      // Sweep won: the seller's transition lost with 409 naming the CURRENT status,
      // and the sweep matched this row (count >= 1).
      expect(transitionResult.status).toBe("rejected");
      if (transitionResult.status === "rejected") {
        expect(transitionResult.reason).toMatchObject({
          status: 409,
          code: "CONFLICT",
          message: expect.stringContaining("currently available"),
        });
      }
      expect(sweepResult.status).toBe("fulfilled");
      expect(
        sweepResult.status === "fulfilled" ? sweepResult.value.count : 0,
      ).toBeGreaterThanOrEqual(1);
      // statusChangedAt is consistent with the winner — the sweep's own `now` stamp.
      expect(row.statusChangedAt!.getTime()).toBe(now.getTime());
    } else {
      // Seller won: the transition fulfilled and the sweep's WHERE matched 0 rows
      // for this listing (this run owns the only stale RESERVED row).
      expect(row.status).toBe("SOLD");
      expect(transitionResult.status).toBe("fulfilled");
      expect(sweepResult.status).toBe("fulfilled");
      expect(
        sweepResult.status === "fulfilled" ? sweepResult.value.count : -1,
      ).toBe(0);
      // statusChangedAt moved past the stale seed — the seller's flip stamped it.
      expect(row.statusChangedAt!.getTime()).toBeGreaterThan(
        staleChangedAt.getTime(),
      );
    }
  });
});

describe("unreserveStale selectivity (D-02)", () => {
  it("flips ONLY stale RESERVED rows; fresh RESERVED and AVAILABLE/SOLD/ARCHIVED are untouched", async () => {
    const now = new Date();
    const cutoff = new Date(now.getTime() - 7 * 86_400_000);
    const stale = await seedListing("unreserve-stale", {
      status: "RESERVED",
      statusChangedAt: new Date(now.getTime() - 8 * 86_400_000),
    });
    const fresh = await seedListing("unreserve-fresh", {
      status: "RESERVED",
      statusChangedAt: now, // changed moments ago — above the cutoff
    });
    const available = await seedListing("unreserve-avail", {
      status: "AVAILABLE",
      statusChangedAt: new Date(now.getTime() - 8 * 86_400_000),
    });
    const sold = await seedListing("unreserve-sold", {
      status: "SOLD",
      statusChangedAt: new Date(now.getTime() - 8 * 86_400_000),
    });
    const archived = await seedListing("unreserve-arch", {
      status: "ARCHIVED",
      statusChangedAt: new Date(now.getTime() - 8 * 86_400_000),
    });
    const result = await unreserveStale(now, cutoff);
    // At least this suite's stale row flipped (a foreign stale RESERVED would also
    // legitimately match — the sweep is global by design).
    expect(result.count).toBeGreaterThanOrEqual(1);
    const flipped = await readRow(stale.id);
    expect(flipped.status).toBe("AVAILABLE");
    expect(flipped.statusChangedAt!.getTime()).toBe(now.getTime());
    // Every non-target is untouched.
    expect((await readRow(fresh.id)).status).toBe("RESERVED");
    expect((await readRow(available.id)).status).toBe("AVAILABLE");
    expect((await readRow(sold.id)).status).toBe("SOLD");
    expect((await readRow(archived.id)).status).toBe("ARCHIVED");
  });
});

describe("archiveExpired selectivity (WORK-02, D-01)", () => {
  it("flips ONLY AVAILABLE ∧ expired rows; expired RESERVED and fresh AVAILABLE are untouched", async () => {
    const now = new Date();
    const yesterday = new Date(now.getTime() - 86_400_000);
    const nextWeek = new Date(now.getTime() + 7 * 86_400_000);
    const expired = await seedListing("archive-expired", {
      status: "AVAILABLE",
      expiresAt: yesterday,
    });
    const fresh = await seedListing("archive-fresh", {
      status: "AVAILABLE",
      expiresAt: nextWeek,
    });
    const expiredReserved = await seedListing("archive-res", {
      status: "RESERVED",
      statusChangedAt: now,
      expiresAt: yesterday, // past TTL but RESERVED — NEVER a sweep target (D-01)
    });
    const result = await archiveExpired(now);
    expect(result.count).toBeGreaterThanOrEqual(1);
    const flipped = await readRow(expired.id);
    expect(flipped.status).toBe("ARCHIVED");
    expect(flipped.statusChangedAt!.getTime()).toBe(now.getTime());
    // Non-targets untouched.
    expect((await readRow(fresh.id)).status).toBe("AVAILABLE");
    expect((await readRow(expiredReserved.id)).status).toBe("RESERVED");
  });
});
