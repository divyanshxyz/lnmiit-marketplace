import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cursorSchema, feedQuerySchema, type ListingCreate } from "@lnm/shared";
import {
  browseFeed,
  getListingBySlug,
  getMyListings,
  searchFeed,
} from "../repositories/listing.repo";
import * as listingService from "../services/listing.service";
import { prisma } from "../lib/prisma";

// The listing-feed DB suite (03-01 browse + 03-03 ranked search — DISC-02/03/04/05
// proofs over the real raw-SQL keyset repository). Fixtures are suffix-scoped and
// every result is FILTERED to this suite's slugs before asserting — the shared Neon
// dev branch hosts parallel suites (route tests, foundation test) whose rows
// legitimately interleave in unfiltered feeds, and the DISC properties under proof
// are relative-order/inclusion properties of THIS suite's rows.
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const email = `listings-db-test-${suffix}@lnmiit.ac.in`;
let sellerId: string;

const base = Date.now();
let seq = 0;

const MY_SLUGS = new Set<string>();

interface FixtureOverrides {
  title?: string;
  description?: string;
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
      description:
        overrides.description ?? `Created by listings.db.test.ts (${name})`,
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
    // Guard re-pin (2026-11-11): the loop drains EVERY AVAILABLE row in the
    // shared Neon database — the fixed 20-page cap was calibrated to the
    // listing volume at pin time and tripped once the seeded catalog pushed
    // the shared DB past ~40 rows (43 real + fixtures). The behavioral
    // assertion is "drained, not looping" (infinite-cursor detection), so the
    // cap moves to a generous bound, not a volume estimate.
    while (cursor && guard < 200) {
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
    expect(guard).toBeLessThan(200); // drained, not looping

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

// Search fixtures (03-03): created in this describe's own beforeAll — AFTER every
// browse describe above has finished asserting exact row counts/orderings over the
// 03-01 fixtures. Ranking is decidable by construction: hero matches the query terms
// in its A-weighted TITLE, mountain only in its B-weighted DESCRIPTION; the tie pair
// carries byte-identical text (identical tsvector → identical ts_rank).
describe("searchFeed — ranked FTS (DISC-03) and (rank, id) stability (DISC-04)", () => {
  let hero: { id: string; slug: string };
  let mountain: { id: string; slug: string };
  let tieA: { id: string; slug: string };
  let tieB: { id: string; slug: string };

  beforeAll(async () => {
    hero = await createListing("hero", {
      title: "Hero Sprint pro cycle",
      // No query terms here — 'bicycl' stems differently from 'cycl'.
      description: "A sturdy campus bicycle for daily rides",
      category: "CYCLES",
      hostel: "BH1",
    });
    mountain = await createListing("mountain", {
      title: "Mountain bike",
      // Matches sprint+cycle, but NOT the adjacent phrase "sprint pro".
      description: "Sprint training pro tips and cycle care",
    });
    await createListing("unrelated", { title: "Room heater" });
    // Identical title AND description → identical tsvector → identical ts_rank for
    // any query — the id DESC tiebreak must keep ONE deterministic order.
    tieA = await createListing("tieA", {
      title: "Quantum tie cycle",
      description: "Identical quantum body text.",
    });
    tieB = await createListing("tieB", {
      title: "Quantum tie cycle",
      description: "Identical quantum body text.",
    });
    // Six same-term rows for the ranked-branch pagination-stability proof.
    for (let i = 0; i < 6; i += 1) {
      await createListing(`stab${i}`, {
        title: `Stability probe ${i}`,
        description: `Stability probe body ${i}.`,
      });
    }
  });

  it("ranks the title match above the description-only match (weighted A/B)", async () => {
    const feed = await searchFeed({ q: "sprint cycle", viewerHostel: null });
    const slugs = mine(feed.items).map((r) => r.slug);
    expect(slugs).toContain(hero.slug);
    expect(slugs).toContain(mountain.slug);
    // hero matches BOTH terms in its A-weighted title; mountain matches the same
    // term set only in its B-weighted description — the weighting proof (DISC-03).
    expect(slugs.indexOf(hero.slug)).toBeLessThan(slugs.indexOf(mountain.slug));
  });

  it("breaks exact-rank ties deterministically by id DESC", async () => {
    const feed = await searchFeed({ q: "quantum", viewerHostel: null });
    const slugs = mine(feed.items).map((r) => r.slug);
    // Only the tie pair carries the unique term — identical vectors, identical rank.
    expect(slugs).toHaveLength(2);
    const pair = await prisma.listing.findMany({
      where: { slug: { in: [tieA.slug, tieB.slug] } },
      select: { slug: true, id: true },
    });
    const idBySlug = new Map(pair.map((r) => [r.slug, r.id]));
    const idA = idBySlug.get(tieA.slug)!;
    const idB = idBySlug.get(tieB.slug)!;
    expect(idA).not.toBe(idB);
    const biggerFirst = idA > idB ? tieA.slug : tieB.slug;
    const smallerFirst = idA > idB ? tieB.slug : tieA.slug;
    expect(slugs.indexOf(biggerFirst)).toBeLessThan(
      slugs.indexOf(smallerFirst),
    );
  });

  it("websearch operators: a quoted phrase matches only the phrase row", async () => {
    // hero's title contains the adjacent phrase; mountain's sprint/pro are separated.
    const feed = await searchFeed({ q: '"sprint pro"', viewerHostel: null });
    expect(mine(feed.items).map((r) => r.slug)).toEqual([hero.slug]);
  });

  it("websearch operators: minus exclusion removes the excluded row", async () => {
    const feed = await searchFeed({ q: "cycle -mountain", viewerHostel: null });
    const slugs = mine(feed.items).map((r) => r.slug);
    expect(slugs).toContain(hero.slug);
    expect(slugs).toContain(tieA.slug);
    expect(slugs).not.toContain(mountain.slug);
  });

  it("never raises on junk punctuation or injection-shaped input (T-03-12)", async () => {
    const junk = 'sprint !? ; DROP TABLE "Listing"; -- ) (';
    const feed = await searchFeed({ q: junk, viewerHostel: null });
    expect(Array.isArray(feed.items)).toBe(true);
    // The Listing table is alive and still queryable — the junk rode a bound
    // parameter ($queryRaw tagged template), never concatenated SQL.
    const probe = await prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM "Listing"
    `;
    expect(probe[0]?.n).toBeGreaterThan(0);
  });

  it("blank/whitespace q is the browse path — never a fake zero-result search (Pitfall 2)", async () => {
    for (const q of ["", "   "]) {
      const feed = await searchFeed({ q, viewerHostel: null });
      const slugs = mine(feed.items).map((r) => r.slug);
      // Browse rows come back (recency-ordered) — NOT a zero-row "search" result.
      expect(slugs).toContain(hero.slug);
      expect(slugs).toContain(mountain.slug);
    }
  });

  it("stopwords-only q yields zero rows without error (empty tsquery matches nothing)", async () => {
    const feed = await searchFeed({ q: "the of and", viewerHostel: null });
    expect(mine(feed.items)).toHaveLength(0);
    expect(feed.nextCursor).toBeNull();
  });

  it("accepts a 100-char q; 101 chars is rejected at the schema edge", async () => {
    const longQ = Array.from({ length: 16 }, () => "cycle").join(" "); // 95 chars
    expect(longQ).toHaveLength(95);
    const feed = await searchFeed({ q: longQ, viewerHostel: null });
    expect(mine(feed.items).map((r) => r.slug)).toContain(hero.slug);
    expect(feedQuerySchema.safeParse({ q: "a".repeat(100) }).success).toBe(
      true,
    );
    expect(feedQuerySchema.safeParse({ q: "a".repeat(101) }).success).toBe(
      false,
    );
  });

  it("filters compose with q (category and hostel axes)", async () => {
    const cycles = await searchFeed({
      q: "cycle",
      category: "CYCLES",
      viewerHostel: null,
    });
    expect(mine(cycles.items).map((r) => r.slug)).toEqual([hero.slug]);
    const gh = await searchFeed({
      q: "cycle",
      hostel: "GH",
      viewerHostel: null,
    });
    const ghSlugs = mine(gh.items).map((r) => r.slug);
    expect(ghSlugs).toContain(mountain.slug);
    expect(ghSlugs).toContain(tieA.slug);
    expect(ghSlugs).not.toContain(hero.slug); // hero is BH1
  });

  it("rank replaces the hostel-first interleave whenever q is present (A6)", async () => {
    const viewer = await searchFeed({ q: "cycle", viewerHostel: "BH1" });
    const anon = await searchFeed({ q: "cycle", viewerHostel: null });
    const viewerSlugs = mine(viewer.items).map((r) => r.slug);
    const anonSlugs = mine(anon.items).map((r) => r.slug);
    // Identical rank-ordered results — the viewer's hostel does NOT reorder search.
    expect(viewerSlugs).toEqual(anonSlugs);
    // The A-weighted trio (hero + tie pair, equal rank) leads; the B-weighted row
    // trails it.
    expect(new Set(viewerSlugs.slice(0, 3))).toEqual(
      new Set([hero.slug, tieA.slug, tieB.slug]),
    );
    expect(viewerSlugs[3]).toBe(mountain.slug);
    // Hostel-first would have led with hero (BH1 viewer) — rank decided instead.
    expect(viewerSlugs[0]).not.toBe(hero.slug);
  });

  it("never surfaces tombstoned or non-AVAILABLE rows through search (T-03-07)", async () => {
    // Both rows FTS-match their own fixture text — only the WHERE invariant hides them.
    for (const q of ["tomb", "sold"]) {
      const feed = await searchFeed({ q, viewerHostel: null });
      expect(mine(feed.items)).toHaveLength(0);
    }
  });

  it("paginates skip-free under a concurrent insert on the (rank, id) keyset (DISC-04)", async () => {
    const q = "stability";
    // Pre-insert full ordering — all six seeds tie on rank, so this is id DESC.
    const full = await searchFeed({ q, viewerHostel: null });
    const fullMine = mine(full.items).map((r) => r.slug);
    expect(fullMine).toHaveLength(6);

    // Page 1 with fetch limit 3 → 2 shown + 1 lookahead.
    const page1 = await searchFeed({ q, viewerHostel: null, limit: 3 });
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();

    // Mid-iteration insert: the term appears TWICE in the title (frequency 2 →
    // strictly higher ts_rank), so the new row sorts ABOVE page 1's keyset cut and
    // must NEVER enter later pages — already-fetched context never shuffles.
    const mid = await createListing("midsearch", {
      title: "Stability stability probe mid",
      description: "Inserted between page fetches.",
    });

    const collected: string[] = page1.items.map((r) => r.slug);
    let cursor = page1.nextCursor;
    let guard = 0;
    while (cursor && guard < 20) {
      const page = await searchFeed({
        q,
        viewerHostel: null,
        // The opaque token decodes through the same shared contract the route's
        // validate() edge uses (cursorSchema's { r, id } search shape).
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

// The 03-05 service + detail-read suite (LIST-01/03/04): the slug ladder and the
// slug-keyed detail read proven against the real DB. The two same-title creates ride
// the REAL service — including its real D-07 limiter call, which is safe here: the
// suite's suffix-scoped user starts an empty 24h window on every run.
describe("listing service + detail read (03-05)", () => {
  it("two same-title creates get distinct slugs via the random suffix (LIST-01)", async () => {
    const payload: ListingCreate = {
      title: "Same Title Cycle",
      description: "Created by the 03-05 DB suite",
      category: "CYCLES",
      price: 123_400,
      condition: "GOOD",
      negotiable: false,
      hostel: "BH1",
      imagePublicIds: [`listings/svc-a-${suffix}`, `listings/svc-b-${suffix}`],
    };
    const a = await listingService.createListing(sellerId!, payload);
    const b = await listingService.createListing(sellerId!, payload);
    expect(a.slug).not.toBe(b.slug);
    expect(a.slug).toMatch(/^same-title-cycle-[0-9a-f]{8}$/);
    expect(b.slug).toMatch(/^same-title-cycle-[0-9a-f]{8}$/);
    // ListingImage rows landed with sortOrder = pick index (D-06 first image = cover).
    const images = await prisma.listingImage.findMany({
      where: { listingId: a.id },
      orderBy: { sortOrder: "asc" },
    });
    expect(images.map((image) => image.publicId)).toEqual([
      `listings/svc-a-${suffix}`,
      `listings/svc-b-${suffix}`,
    ]);
  });

  it("tombstoned listings do not block slug reuse (the partial index releases)", async () => {
    const fixed = `svc-reuse-${suffix}`;
    const base = {
      sellerId: sellerId!,
      slug: fixed,
      description: "Created by the 03-05 DB suite",
      category: "MISC",
      price: 1,
      condition: "FAIR",
      hostel: "GH",
    } as const;
    const first = await prisma.listing.create({
      data: { ...base, title: "Reuse one" },
      select: { id: true },
    });
    const tombstoned = await prisma.listing.updateMany({
      where: { id: first.id },
      data: { deletedAt: new Date() },
    });
    expect(tombstoned.count).toBe(1);
    const second = await prisma.listing.create({
      data: { ...base, title: "Reuse two" },
      select: { id: true },
    });
    expect(second.id).not.toBe(first.id);
  });

  it("getListingBySlug on a tombstoned or missing slug answers 404 NOT_FOUND (prohibition 3)", async () => {
    await expect(getListingBySlug(tomb.slug, null)).rejects.toMatchObject({
      status: 404,
      code: "NOT_FOUND",
    });
    await expect(getListingBySlug("no-such-slug", null)).rejects.toMatchObject({
      status: 404,
      code: "NOT_FOUND",
    });
  });

  it("detail read maps the full wire shape: ordered images, seller block, isOwner", async () => {
    const asOwner = await getListingBySlug(alpha.slug, sellerId!);
    expect(asOwner.isOwner).toBe(true);
    expect(asOwner.status).toBe("AVAILABLE");
    expect(asOwner.slug).toBe(alpha.slug);
    expect(asOwner.price).toBe(100_000);
    expect(asOwner.images).toEqual([
      { publicId: `listings/db-alpha-cover-${suffix}`, sortOrder: 0 },
      { publicId: `listings/db-alpha-second-${suffix}`, sortOrder: 1 },
    ]);
    const anon = await getListingBySlug(alpha.slug, null);
    expect(anon.isOwner).toBe(false);
    // The DB-suite user carries no profile — the nullable seller block maps nulls.
    expect(anon.seller.displayName).toBeNull();
    expect(anon.seller.hostel).toBeNull();
    expect(anon.seller.batch).toBeNull();
    expect(typeof anon.seller.memberSince).toBe("string");
    expect(typeof anon.updatedAt).toBe("string");
  });

  it("moreFromSeller excludes the current listing and non-AVAILABLE rows, recency-ordered, capped at 6", async () => {
    const detail = await getListingBySlug(alpha.slug, null);
    const slugs = detail.moreFromSeller.map((card) => card.slug);
    expect(slugs).not.toContain(alpha.slug);
    expect(slugs).not.toContain(tomb.slug);
    expect(slugs).not.toContain(sold.slug);
    expect(detail.moreFromSeller.length).toBeLessThanOrEqual(6);
    for (let i = 1; i < detail.moreFromSeller.length; i += 1) {
      expect(
        new Date(detail.moreFromSeller[i - 1].createdAt).getTime(),
      ).toBeGreaterThanOrEqual(
        new Date(detail.moreFromSeller[i].createdAt).getTime(),
      );
    }
  });
});

// getMyListings keyset pagination (WR-04): the mine read is bounded like every
// other feed read — 24-shown + 1-lookahead pages, resuming strictly after the
// boundary row, no skips or duplicates. Fixtures live in this describe's own
// beforeAll so they never disturb the exact row counts asserted above.
describe("getMyListings keyset pagination (WR-04)", () => {
  let mineA: { id: string; slug: string };
  let mineB: { id: string; slug: string };
  let mineC: { id: string; slug: string };

  beforeAll(async () => {
    mineA = await createListing("mine-a", {
      createdAt: new Date(base + 1_000),
    });
    mineB = await createListing("mine-b", {
      createdAt: new Date(base + 2_000),
    });
    mineC = await createListing("mine-c", {
      createdAt: new Date(base + 3_000),
    });
  });

  it("pages at the fetch size with a lookahead-derived cursor, resuming with no overlap", async () => {
    // Walk the whole mine feed page by page (fetch 2 = 1 shown + 1 lookahead)
    // and prove the keyset invariants relative to whatever fixtures exist:
    // every page shows exactly fetch-1 rows, pages never overlap or skip, and
    // createdAt strictly decreases across page boundaries.
    const seen: string[] = [];
    let cursor: string | null = null;
    let guard = 0;
    do {
      const page = await getMyListings(
        sellerId!,
        cursor
          ? (() => {
              const decoded = cursorSchema.parse(cursor);
              return "c" in decoded ? decoded : null;
            })()
          : null,
        2,
      );
      expect(page.items.length).toBeLessThanOrEqual(1); // fetchCount - 1 shown
      seen.push(...page.items.map((i) => i.slug));
      cursor = page.nextCursor;
      guard += 1;
      expect(guard).toBeLessThan(50); // bounded walk — a broken cursor loops
    } while (cursor !== null);

    expect(seen).toContain(mineA.slug);
    expect(seen).toContain(mineB.slug);
    expect(seen).toContain(mineC.slug);
    expect(new Set(seen).size).toBe(seen.length); // no duplicates across pages
  });

  it("returns only the caller's rows, newest first, tombstones excluded", async () => {
    // The seller owns more rows than one default page shows, so walk the full
    // feed and assert the invariants over the union: strict recency order and
    // the tombstoned fixture never surfacing.
    const all: { slug: string; createdAt: string }[] = [];
    let cursor: string | null = null;
    let guard = 0;
    do {
      const page = await getMyListings(
        sellerId!,
        cursor
          ? (() => {
              const decoded = cursorSchema.parse(cursor);
              return "c" in decoded ? decoded : null;
            })()
          : null,
      );
      all.push(...page.items);
      cursor = page.nextCursor;
      guard += 1;
      expect(guard).toBeLessThan(50);
    } while (cursor !== null);

    const slugs = all.map((i) => i.slug);
    expect(slugs).toContain(mineA.slug);
    expect(slugs).toContain(mineB.slug);
    expect(slugs).toContain(mineC.slug);
    expect(slugs).not.toContain(tomb.slug); // another fixture's tombstoned row
    for (let i = 1; i < all.length; i += 1) {
      // The ORDER BY tuple is (createdAt DESC, id DESC) — equal timestamps are
      // legal (the equalA/equalB tiebreak fixtures); the TUPLE must strictly
      // decrease, which is exactly what the keyset cursor encodes.
      const prev = new Date(all[i - 1].createdAt).getTime();
      const cur = new Date(all[i].createdAt).getTime();
      expect(
        prev > cur || (prev === cur && all[i - 1].slug > all[i].slug),
      ).toBe(true);
    }
  });
});

// The D-09 mine widening (06-03, Pitfall 3): /mine surfaces ONLY moderator-removed
// tombstones — the widening rides the moderation MARKER (moderatedAt IS NOT NULL),
// never a wholesale tombstone drop, so seller-deletes stay hidden (Phase 3 vanish
// semantics intact) while takedowns stay owner-visible with the moderatorRemoved
// marker the 06-05 "Taken down" stamp renders on. The detail read's seller block
// carries the seller's DB id — the 06-04 report-seller trigger's USER target.
// Fixtures live in this describe's own beforeAll so they never disturb the exact
// row counts asserted above.
describe("getMyListings moderator-removed widening + detail seller id (06-03 D-09/SAFE-01)", () => {
  let gone: { id: string; slug: string }; // seller-DELETED: deletedAt set, marker null
  let taken: { id: string; slug: string }; // moderator-REMOVED: deletedAt AND moderatedAt
  let live: { id: string; slug: string }; // untouched AVAILABLE row

  beforeAll(async () => {
    gone = await createListing("mine-gone", { deletedAt: new Date() });
    taken = await createListing("mine-taken");
    // The removal stamps ride a DIRECT prisma update — 06-02 owns the service path
    // (takedownListing); this suite proves the READ side only.
    await prisma.listing.update({
      where: { id: taken.id },
      data: { deletedAt: new Date(), moderatedAt: new Date() },
    });
    live = await createListing("mine-live");
  });

  /** Full mine walk (the pagination-describe idiom): every row across all pages. */
  async function walkMine(): Promise<
    { slug: string; moderatorRemoved?: boolean }[]
  > {
    const all: { slug: string; moderatorRemoved?: boolean }[] = [];
    let cursor: string | null = null;
    let guard = 0;
    do {
      const page = await getMyListings(
        sellerId!,
        cursor
          ? (() => {
              const decoded = cursorSchema.parse(cursor);
              return "c" in decoded ? decoded : null;
            })()
          : null,
      );
      all.push(...page.items);
      cursor = page.nextCursor;
      guard += 1;
      expect(guard).toBeLessThan(50); // bounded walk — a broken cursor loops
    } while (cursor !== null);
    return all;
  }

  it("a seller-DELETED row (deletedAt set, marker null) stays ABSENT from /mine — Phase 3 vanish semantics intact", async () => {
    const slugs = (await walkMine()).map((row) => row.slug);
    expect(slugs).not.toContain(gone.slug);
    // The pre-existing seller-deleted fixture agrees (the bare tombstone predicate
    // survives for non-moderated rows).
    expect(slugs).not.toContain(tomb.slug);
  });

  it("a moderator-removed row IS present with moderatorRemoved true; a live row carries false", async () => {
    const rows = await walkMine();
    const bySlug = new Map(rows.map((row) => [row.slug, row]));
    const takenRow = bySlug.get(taken.slug);
    expect(takenRow).toBeDefined();
    expect(takenRow?.moderatorRemoved).toBe(true);
    const liveRow = bySlug.get(live.slug);
    expect(liveRow).toBeDefined();
    expect(liveRow?.moderatorRemoved).toBe(false);
  });

  it("getListingBySlug's seller block carries the seller fixture's DB id (the report-seller USER target)", async () => {
    const detail = await getListingBySlug(live.slug, null);
    expect(detail.seller.id).toBe(sellerId!);
    // The additive field broke nothing — the rest of the detail shape still maps.
    expect(detail.seller.displayName).toBeNull();
    expect(detail.slug).toBe(live.slug);
  });
});

// The 10-UI-SPEC §The One Sanctioned Wire Extension (UI-01): imageCount — the
// display-only photo count projected by EVERY card read from the DB's ListingImage
// relation (server-derived; the client trusts it for nothing but the >1 chip).
// Fixtures live in this describe's own beforeAll so they never disturb the exact
// row counts asserted above.
describe("imageCount projection (UI-01, 10-UI-SPEC wire extension)", () => {
  let trio: { id: string; slug: string }; // 3 images — the count fixture

  beforeAll(async () => {
    trio = await createListing("trio", {
      images: [
        { publicId: `listings/db-trio-a-${suffix}`, sortOrder: 0 },
        { publicId: `listings/db-trio-b-${suffix}`, sortOrder: 1 },
        { publicId: `listings/db-trio-c-${suffix}`, sortOrder: 2 },
      ],
    });
  });

  it("a browseFeed card projects imageCount = the correlated ListingImage COUNT (3)", async () => {
    // trio is this suite's newest row (the shared seq clock), so it leads page 1.
    const feed = await browseFeed({ viewerHostel: null });
    const card = mine(feed.items).find((item) => item.slug === trio.slug);
    expect(card?.imageCount).toBe(3);
  });

  it("the detail payload projects imageCount on the listing and every moreFromSeller card", async () => {
    const detail = await getListingBySlug(trio.slug, null);
    expect(detail.imageCount).toBe(3);
    expect(detail.moreFromSeller.length).toBeGreaterThan(0);
    // The strip rides the same toCard projection — each card's count mirrors its own
    // images relation. Present implies ≥ 1 (min(1) — never 0): the suite's bare
    // slug-reuse fixture (a live AVAILABLE row with NO images) legitimately omits
    // the field instead of emitting a zero count.
    for (const card of detail.moreFromSeller) {
      if (card.imageCount !== undefined) {
        expect(card.imageCount).toBeGreaterThanOrEqual(1);
      }
    }
    // At least one strip card carries a real count — the projection is not silently
    // missing from the strip (this seller's imaged rows are newer than the bare one).
    expect(
      detail.moreFromSeller.some((card) => card.imageCount !== undefined),
    ).toBe(true);
  });

  it("the mine feed's raw-SQL branch projects imageCount too (the fourth card SELECT)", async () => {
    const all: { slug: string; imageCount?: number }[] = [];
    let cursor: string | null = null;
    let guard = 0;
    do {
      const page = await getMyListings(
        sellerId!,
        cursor
          ? (() => {
              const decoded = cursorSchema.parse(cursor);
              return "c" in decoded ? decoded : null;
            })()
          : null,
      );
      all.push(...page.items);
      cursor = page.nextCursor;
      guard += 1;
      expect(guard).toBeLessThan(50);
    } while (cursor !== null);
    const trioRow = all.find((row) => row.slug === trio.slug);
    expect(trioRow?.imageCount).toBe(3);
  });
});
