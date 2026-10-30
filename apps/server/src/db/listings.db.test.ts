import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cursorSchema } from "@lnm/shared";
import { browseFeed } from "../repositories/listing.repo";
import { prisma } from "../lib/prisma";

// The browse-feed DB suite (DISC-02/04/05 proofs over the real raw-SQL keyset
// repository). Fixtures are suffix-scoped and every result is FILTERED to this suite's
// slugs before asserting — the shared Neon dev branch hosts parallel suites (route
// tests, foundation test) whose rows legitimately interleave in unfiltered feeds, and
// the DISC properties under proof are relative-order/inclusion properties of THIS
// suite's rows.
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const email = `listings-db-test-${suffix}@lnmiit.ac.in`;
let sellerId: string;

const base = Date.now();
let seq = 0;

const MY_SLUGS = new Set<string>();

interface FixtureOverrides {
  title?: string;
  category?:
    | "CYCLES"
    | "TEXTBOOKS"
    | "ROOM_ESSENTIALS"
    | "COOLERS_FANS"
    | "ELECTRONICS"
    | "LAB_GEAR"
    | "SPORTS"
    | "TICKETS_EVENTS"
    | "MISC";
  hostel?: "BH1" | "BH2" | "BH3" | "BH4" | "GH";
  condition?: "NEW" | "LIKE_NEW" | "GOOD" | "FAIR";
  price?: number;
  status?: "AVAILABLE" | "SOLD";
  deletedAt?: Date;
  createdAt?: Date;
  images?: { publicId: string; sortOrder: number }[];
}

async function createListing(name: string, overrides: FixtureOverrides = {}) {
  const slug = `${name}-${suffix}`;
  const createdAt = overrides.createdAt ?? new Date(base + seq * 1000);
  seq += 1;
  const row = await prisma.listing.create({
    data: {
      sellerId: sellerId!,
      slug,
      title: overrides.title ?? `${name} listing`,
      description: `Created by listings.db.test.ts (${name})`,
      category: overrides.category ?? "MISC",
      price: overrides.price ?? 100_000,
      condition: overrides.condition ?? "GOOD",
      hostel: overrides.hostel ?? "GH",
      status: overrides.status ?? "AVAILABLE",
      deletedAt: overrides.deletedAt,
      createdAt,
      images: overrides.images
        ? { create: overrides.images }
        : {
            create: [
              { publicId: `listings/db-${name}-${suffix}`, sortOrder: 0 },
            ],
          },
    },
    select: { id: true, slug: true },
  });
  MY_SLUGS.add(slug);
  return row;
}

// Fixture map (prices in integer paise; createdAt staggered for deterministic recency).
let alpha: { id: string; slug: string }; // CYCLES  BH1 GOOD    ₹1000  + 2 images (cover proof)
let bravo: { id: string; slug: string }; // TEXTBK  BH2 LIKE_NEW ₹50
let charlie: { id: string; slug: string }; // ROOM   BH1 GOOD    ₹300  (inside price range)
let delta: { id: string; slug: string }; // COOL    GH  FAIR    ₹99   (min boundary)
let echo: { id: string; slug: string }; // LAB     BH3 NEW     ₹500  (max boundary)
let foxtrot: { id: string; slug: string }; // SPORT  BH1 GOOD    ₹45
let golf: { id: string; slug: string }; // TICKET  BH4 NEW     ₹20
let hotel: { id: string; slug: string }; // MISC    BH2 FAIR    ₹10
let tomb: { id: string; slug: string }; // CYCLES  BH1 — deletedAt set
let sold: { id: string; slug: string }; // CYCLES  BH2 — status SOLD
let equalA: { id: string; slug: string }; // identical createdAt pair (id tiebreak)
let equalB: { id: string; slug: string };

beforeAll(async () => {
  const user = await prisma.user.create({
    data: { email },
    select: { id: true },
  });
  sellerId = user.id;

  alpha = await createListing("alpha", {
    category: "CYCLES",
    hostel: "BH1",
    condition: "GOOD",
    price: 100_000,
    images: [
      { publicId: `listings/db-alpha-cover-${suffix}`, sortOrder: 0 },
      { publicId: `listings/db-alpha-second-${suffix}`, sortOrder: 1 },
    ],
  });
  bravo = await createListing("bravo", {
    category: "TEXTBOOKS",
    hostel: "BH2",
    condition: "LIKE_NEW",
    price: 5_000,
  });
  charlie = await createListing("charlie", {
    category: "ROOM_ESSENTIALS",
    hostel: "BH1",
    condition: "GOOD",
    price: 30_000,
  });
  delta = await createListing("delta", {
    category: "COOLERS_FANS",
    hostel: "GH",
    condition: "FAIR",
    price: 9_900, // exactly the min boundary (₹99)
  });
  echo = await createListing("echo", {
    category: "LAB_GEAR",
    hostel: "BH3",
    condition: "NEW",
    price: 50_000, // exactly the max boundary (₹500)
  });
  foxtrot = await createListing("foxtrot", {
    category: "SPORTS",
    hostel: "BH1",
    condition: "GOOD",
    price: 4_500,
  });
  golf = await createListing("golf", {
    category: "TICKETS_EVENTS",
    hostel: "BH4",
    condition: "NEW",
    price: 2_000,
  });
  hotel = await createListing("hotel", {
    category: "MISC",
    hostel: "BH2",
    condition: "FAIR",
    price: 1_000,
  });
  tomb = await createListing("tomb", {
    category: "CYCLES",
    hostel: "BH1",
    price: 10_000,
    deletedAt: new Date(),
  });
  sold = await createListing("sold", {
    category: "CYCLES",
    hostel: "BH2",
    price: 20_000,
    status: "SOLD",
  });
  // Identical createdAt — the id DESC tiebreak must keep one stable order.
  const shared = new Date(base + seq * 1000);
  seq += 1;
  equalA = await createListing("equalA", { createdAt: shared });
  equalB = await createListing("equalB", { createdAt: shared });
});

afterAll(async () => {
  // Cleanup guard (01-REVIEW CRITICAL CR-01, copied verbatim): a failed beforeAll
  // leaves sellerId unset — Prisma deleteMany ignores `undefined` filters, so an
  // unguarded cleanup here would wipe every User+Listing row on the shared Neon
  // dev branch.
  if (!sellerId) return;
  await prisma.listing.deleteMany({ where: { sellerId } });
  await prisma.user.deleteMany({ where: { id: sellerId } });
  await prisma.$disconnect();
});

/** Filter a feed's items down to this suite's slugs (parallel-suite isolation). */
function mine<T extends { slug: string }>(items: T[]): T[] {
  return items.filter((item) => MY_SLUGS.has(item.slug));
}

describe("browseFeed filters (DISC-02 — correct AND complete)", () => {
  it("category filter returns exactly the matching AVAILABLE rows (tombstoned/SOLD excluded)", async () => {
    const feed = await browseFeed({ category: "CYCLES", viewerHostel: null });
    const slugs = mine(feed.items).map((item) => item.slug);
    // tomb and sold are CYCLES too — they must never surface.
    expect(slugs).toEqual([alpha.slug]);
  });

  it("hostel filter returns exactly the matching rows in recency order", async () => {
    const feed = await browseFeed({ hostel: "BH1", viewerHostel: null });
    expect(mine(feed.items).map((item) => item.slug)).toEqual([
      foxtrot.slug,
      charlie.slug,
      alpha.slug,
    ]);
  });

  it("condition filter returns exactly the matching rows", async () => {
    const feed = await browseFeed({ condition: "NEW", viewerHostel: null });
    // Recency DESC: golf (base+6s) is newer than echo (base+4s).
    expect(mine(feed.items).map((item) => item.slug)).toEqual([
      golf.slug,
      echo.slug,
    ]);
  });

  it("exposes the cover image = minimum sortOrder (D-06 first image is the cover)", async () => {
    const feed = await browseFeed({ viewerHostel: null });
    const alphaCard = mine(feed.items).find((item) => item.slug === alpha.slug);
    expect(alphaCard?.coverPublicId).toBe(`listings/db-alpha-cover-${suffix}`);
  });

  it("unfiltered anonymous browse returns every AVAILABLE row of this suite", async () => {
    const feed = await browseFeed({ viewerHostel: null });
    const slugs = mine(feed.items).map((item) => item.slug);
    // 12 created: 10 visible (alpha..hotel + equalA/B) minus tomb + sold = 10.
    expect(slugs).toHaveLength(10);
    expect(slugs).toEqual(expect.arrayContaining([bravo.slug, hotel.slug]));
  });
});

describe("browseFeed price bounds (DISC-02 — inclusive, rupees→paise)", () => {
  it("min and max are inclusive: rows priced exactly at both bounds appear", async () => {
    const feed = await browseFeed({ min: 99, max: 500, viewerHostel: null });
    const slugs = mine(feed.items).map((item) => item.slug);
    // In range: charlie ₹300, delta ₹99 (= min), echo ₹500 (= max) — recency DESC.
    expect(slugs).toEqual([echo.slug, delta.slug, charlie.slug]);
    expect(slugs).toContain(delta.slug); // ₹99 = min boundary
    expect(slugs).toContain(echo.slug); // ₹500 = max boundary
    expect(slugs).not.toContain(alpha.slug); // ₹1000 above max
    expect(slugs).not.toContain(bravo.slug); // ₹50 below min
    expect(slugs).toHaveLength(3);
  });

  it("min greater than max returns zero rows — never a server error", async () => {
    const feed = await browseFeed({ min: 500, max: 100, viewerHostel: null });
    expect(mine(feed.items)).toHaveLength(0);
    expect(feed.nextCursor).toBeNull();
  });
});

describe("browseFeed ordering (DISC-02 — recency with id tiebreak)", () => {
  it("anonymous order is createdAt DESC, with id DESC breaking equal-createdAt ties", async () => {
    const feed = await browseFeed({ viewerHostel: null });
    const rows = mine(feed.items);
    // Strict recency walk: each step non-increasing in createdAt.
    for (let i = 1; i < rows.length; i += 1) {
      expect(new Date(rows[i - 1].createdAt).getTime()).toBeGreaterThanOrEqual(
        new Date(rows[i].createdAt).getTime(),
      );
    }
    // The identical-createdAt pair keeps ONE deterministic order: larger id first.
    const pair = await prisma.listing.findMany({
      where: { slug: { in: [equalA.slug, equalB.slug] } },
      select: { slug: true, id: true },
    });
    const idBySlug = new Map(pair.map((r) => [r.slug, r.id]));
    const posA = rows.findIndex((r) => r.slug === equalA.slug);
    const posB = rows.findIndex((r) => r.slug === equalB.slug);
    expect(posA).toBeGreaterThan(-1);
    expect(posB).toBeGreaterThan(-1);
    const idA = idBySlug.get(equalA.slug)!;
    const idB = idBySlug.get(equalB.slug)!;
    expect(idA).not.toBe(idB);
    const biggerIdPos = idA > idB ? posA : posB;
    const smallerIdPos = idA > idB ? posB : posA;
    expect(biggerIdPos).toBeLessThan(smallerIdPos);
  });
});

describe("browseFeed hostel-first interleave (DISC-05, A6)", () => {
  it("viewer's own-hostel rows lead in recency order; other hostels follow in recency order", async () => {
    const feed = await browseFeed({ viewerHostel: "BH1" });
    const rows = mine(feed.items);
    const slugs = rows.map((r) => r.slug);
    // Own-hostel block leads: foxtrot, charlie, alpha (recency within the block) —
    // the tombstoned CYCLES row matches BOTH the hostel and viewer hostel but never
    // surfaces.
    expect(slugs.slice(0, 3)).toEqual([foxtrot.slug, charlie.slug, alpha.slug]);
    // Everything after the block is non-BH1, still recency-ordered.
    const rest = rows.slice(3);
    expect(rest.map((r) => r.slug)).not.toContain(alpha.slug);
    expect(rest.map((r) => r.slug)).not.toContain(charlie.slug);
    for (let i = 1; i < rest.length; i += 1) {
      expect(new Date(rest[i - 1].createdAt).getTime()).toBeGreaterThanOrEqual(
        new Date(rest[i].createdAt).getTime(),
      );
    }
  });
});

describe("browseFeed keyset stability (DISC-04)", () => {
  it("pagination under a concurrent insert neither duplicates nor skips rows", async () => {
    // Pre-insert full ordering — the recency anchor for the stability proof.
    const full = await browseFeed({ viewerHostel: null });
    const fullMine = mine(full.items).map((r) => r.slug);

    // Page 1 with fetch limit 3 → 2 shown + 1 lookahead.
    const page1 = await browseFeed({ viewerHostel: null, limit: 3 });
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();

    // Mid-iteration insert: the newest listing sorts ABOVE page 1's keyset cut, so it
    // must NEVER enter later pages (already-fetched context never shuffles).
    const mid = await createListing("miditer", { hostel: "GH" });

    const collected: string[] = [...page1.items.map((r) => r.slug)];
    let cursor = page1.nextCursor;
    let guard = 0;
    while (cursor && guard < 20) {
      const page = await browseFeed({
        viewerHostel: null,
        // The opaque token decodes through the same shared contract the route's
        // validate() edge uses (cursorSchema's base64url-JSON transform).
        cursor: cursorSchema.parse(cursor),
        limit: 3,
      });
      collected.push(...page.items.map((r) => r.slug));
      cursor = page.nextCursor;
      guard += 1;
    }
    expect(guard).toBeLessThan(20); // drained, not looping

    // The mid-iteration insert never appears (above the cut).
    expect(collected).not.toContain(mid.slug);

    // No duplicates anywhere across pages.
    expect(new Set(collected).size).toBe(collected.length);

    // No skips: my rows collected across pages equal my pre-insert full ordering,
    // in order — later pages continued exactly where page 1 stopped.
    expect(collected.filter((s) => MY_SLUGS.has(s))).toEqual(fullMine);
  });
});

describe("browseFeed tombstone invariant (T-03-07)", () => {
  it("tombstoned and non-AVAILABLE rows never appear in any query shape", async () => {
    const shapes = await Promise.all([
      browseFeed({ viewerHostel: null }),
      browseFeed({ viewerHostel: "BH1" }),
      browseFeed({ category: "CYCLES", viewerHostel: null }),
      browseFeed({ hostel: "BH1", viewerHostel: null }),
      browseFeed({ min: 0, max: 999_999, viewerHostel: null }),
    ]);
    for (const feed of shapes) {
      const slugs = mine(feed.items).map((r) => r.slug);
      expect(slugs).not.toContain(tomb.slug);
      expect(slugs).not.toContain(sold.slug);
    }
  });
});
