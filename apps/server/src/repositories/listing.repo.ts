import type {
  FeedQuery,
  FeedResponse,
  ListingCard,
  ListingDetail,
  ListingStatus,
} from "@lnm/shared";
import { AppError } from "../api/middleware/appError";
import { prisma } from "../lib/prisma";
import { findViewerRoomForListing } from "./chat.repo";

// Listing data access (03-01 browse + 03-03 ranked search feeds, DISC-02/03/04/05;
// 03-05 detail + mine reads, LIST-04; 04-01 status widening + sweep flips,
// LIST-05/06/D-01/D-02/D-05): module over the raw-SQL keyset feed, the slug-keyed
// detail read, the seller's own list, and the two batch sweep seams.
// Status visibility (D-05, 04-01): the feed/search WHERE clauses are UNCHANGED and stay
// AVAILABLE-only — zero query/keyset churn, and their payloads stay status-free (the
// SELECT never fetches the column). The detail read (getListingBySlug) serves
// non-AVAILABLE rows (RESERVED/SOLD/ARCHIVED reachable via direct link) with the REAL
// status, and the mine read stamps each card with the current status so the seller grid
// can offer transitions. Tombstoned rows never surface through ANY read (T-03-07) —
// with the ONE Phase 6 exception: the seller's own /mine read widens by the D-09
// moderation MARKER (moderatedAt IS NOT NULL), so moderator-removed rows stay
// owner-visible while seller-deletes stay hidden (06-03, Pitfall 3).
// Phase 5 (05-01, Research A5): the detail payload additionally carries the viewer's
// chat-room pointer (viewerRoomId — the buyer's existing room for this listing, else
// null); feed/search/mine projections stay untouched (the additive detail widening).
// - Keyset tuples always end in the unique id — ((hostelMatch,) createdAt, id) for
//   browse, (ts_rank, id) for search — row-value comparison cannot merge, skip, or
//   duplicate rows at the boundary (DISC-04); every component is immutable per row, so
//   inserts never shift later pages.
// - q is never string-concatenated: $queryRaw tagged templates only, every value a
//   parameter (T-03-01/T-03-12). Blank/whitespace q normalizes to the browse path,
//   never an FTS path (Pitfall 2 guard — enforced in the route branch AND re-checked
//   inside searchFeed). With q present, rank ordering REPLACES the hostel-first
//   interleave (A6); the enum/price filters compose with either ordering.
// - LIMIT fetches one LOOKAHEAD row beyond the shown page: nextCursor is emitted only
//   when that row exists, so the client can never fetch an empty next page (UI-SPEC:
//   24 lean cards per page; default 25 = 24 shown + 1 lookahead).
// - Cursor payloads arrive already decoded by cursorSchema (feedQuerySchema stashed on
//   req.validated by validate()) — this file only ENCODES opaque tokens. Shapes are
//   discriminated by their keys (browse carries { c, id, h }, search carries { r, id });
//   a token of the OTHER branch is treated as absent — a new query context legitimately
//   starts at page 1 — never mixed into the wrong keyset tuple.

/** Default fetch: 24 shown rows + 1 lookahead (UI-SPEC S2 item 6). */
const DEFAULT_FETCH = 25;

interface FeedRow {
  id: string;
  slug: string;
  title: string;
  price: number;
  // PG enum columns arrive as strings via the pg adapter — their value set IS the
  // Prisma enum union (the $queryRaw generic is the assertion point).
  condition: "NEW" | "LIKE_NEW" | "GOOD" | "FAIR";
  negotiable: boolean;
  hostel: "BH1" | "BH2" | "BH3" | "BH4" | "GH";
  createdAt: Date;
  coverPublicId: string | null;
  // OPTIONAL (04-01): only getMyListings SELECTs the status column, so its mine cards
  // carry the current status while browse/search projections stay status-free (D-05).
  status?: ListingStatus;
  // OPTIONAL (06-03, D-09): only getMyListings SELECTs the moderation-marker boolean
  // — mine cards carry it (true for takedowns, false for live rows) while feed/search
  // projections omit it (Pitfall 3: the 06-05 stamp renders on the marker alone).
  moderatorRemoved?: boolean;
  // NON-OPTIONAL (UI-01, 10-UI-SPEC §The One Sanctioned Wire Extension): ALL FOUR raw
  // card SELECTs (browse x2, search, mine) project the correlated ListingImage COUNT,
  // so every row carries it. The shared schema's optionality is stale-payload tolerance
  // only — a live projection always has a count (0-image rows omit the field in toCards,
  // matching the schema's min(1) "absent, never zero" rule).
  imageCount: number;
}

/** Search rows carry the boundary rank for the (rank, id) keyset + cursor token. */
interface SearchFeedRow extends FeedRow {
  rank: number;
}

type CursorPayload = NonNullable<FeedQuery["cursor"]>;

/** Opaque base64url token over the browse boundary row — { c: createdAt ISO, id, h }. */
function encodeCursor(row: FeedRow, hostelMatch: 0 | 1): string {
  return Buffer.from(
    JSON.stringify({
      c: row.createdAt.toISOString(),
      id: row.id,
      h: hostelMatch,
    }),
  ).toString("base64url");
}

/** Opaque base64url token over the search boundary row — { r: rank, id }. */
function encodeSearchCursor(row: SearchFeedRow): string {
  return Buffer.from(JSON.stringify({ r: row.rank, id: row.id })).toString(
    "base64url",
  );
}

/** Wire cards (D-02 lean contents) — the same projection both branches return. Rows
 * that SELECTed status (mine only, 04-01) carry it; feed rows omit it (D-05). The
 * moderatorRemoved marker (mine only, 06-03) rides the same optional mechanism.
 * imageCount (UI-01, 10-UI-SPEC §The One Sanctioned Wire Extension): every caller's
 * SELECT projects it, so every row with images carries it; a 0-image row OMITS the
 * field — the shared schema pins min(1) (absent, never zero) and the routes re-parse
 * outbound payloads through it, so emitting 0 would reject the whole page. */
function toCards(rows: FeedRow[]) {
  return rows.map((row) => ({
    slug: row.slug,
    title: row.title,
    price: row.price,
    condition: row.condition,
    negotiable: row.negotiable,
    hostel: row.hostel,
    coverPublicId: row.coverPublicId,
    createdAt: row.createdAt.toISOString(),
    ...(row.status !== undefined ? { status: row.status } : {}),
    ...(row.moderatorRemoved !== undefined
      ? { moderatorRemoved: Boolean(row.moderatorRemoved) }
      : {}),
    ...(row.imageCount > 0 ? { imageCount: row.imageCount } : {}),
  }));
}

/**
 * The browse feed: filters (category/hostel/condition enums + inclusive rupee price
 * range), hostel-first interleave when the viewer is logged in (A6: applies whenever q
 * is absent — ranked searchFeed replaces it whenever q is present), plain recency for
 * anonymous, and a stable keyset page. `limit` (fetch size, min 2) exists for tests;
 * callers default to the UI-SPEC 24-shown page.
 */
export async function browseFeed(
  params: FeedQuery & { viewerHostel: string | null; limit?: number },
): Promise<FeedResponse> {
  const fetchCount = Math.max(2, params.limit ?? DEFAULT_FETCH);
  const category = params.category ?? null;
  const hostel = params.hostel ?? null;
  const condition = params.condition ?? null;
  // Feed filters arrive in RUPEES; the DB stores integer PAISE — convert before SQL.
  const minPaise = params.min != null ? params.min * 100 : null;
  const maxPaise = params.max != null ? params.max * 100 : null;
  // Browse keyset consumes only browse-shaped tokens ({ c, id, h }) — a search token
  // carried onto the browse path (fresh context after a search) starts at page 1.
  const cursor: CursorPayload | null =
    params.cursor && "c" in params.cursor ? params.cursor : null;
  const viewerHostel = params.viewerHostel;

  const rows = viewerHostel
    ? await prisma.$queryRaw<FeedRow[]>`
      SELECT
        "Listing"."id",
        "Listing"."slug",
        "Listing"."title",
        "Listing"."price",
        "Listing"."condition",
        "Listing"."negotiable",
        "Listing"."hostel",
        "Listing"."createdAt",
        (SELECT li."publicId" FROM "ListingImage" li
          WHERE li."listingId" = "Listing"."id"
          ORDER BY li."sortOrder" ASC, li."id" ASC
          LIMIT 1) AS "coverPublicId",
      (SELECT COUNT(*)::int FROM "ListingImage" li
        WHERE li."listingId" = "Listing"."id") AS "imageCount",
        (SELECT COUNT(*)::int FROM "ListingImage" li
          WHERE li."listingId" = "Listing"."id") AS "imageCount"
      FROM "Listing"
      WHERE "Listing"."deletedAt" IS NULL
        AND "Listing".status = 'AVAILABLE'
        AND (${category}::"ListingCategory" IS NULL
             OR "Listing"."category" = ${category}::"ListingCategory")
        AND (${hostel}::"Hostel" IS NULL
             OR "Listing"."hostel" = ${hostel}::"Hostel")
        AND (${condition}::"Condition" IS NULL
             OR "Listing"."condition" = ${condition}::"Condition")
        AND (${minPaise}::int IS NULL OR "Listing"."price" >= ${minPaise})
        AND (${maxPaise}::int IS NULL OR "Listing"."price" <= ${maxPaise})
        AND (${cursor?.h ?? null}::int IS NULL
             OR ((CASE WHEN "Listing"."hostel" = ${viewerHostel}::"Hostel"
                       THEN 1 ELSE 0 END),
                 "Listing"."createdAt",
                 "Listing"."id")
                   < (${cursor?.h ?? null}::int,
                      ${cursor?.c ?? null}::timestamptz,
                      ${cursor?.id ?? null}::text))
      ORDER BY (CASE WHEN "Listing"."hostel" = ${viewerHostel}::"Hostel"
                     THEN 1 ELSE 0 END) DESC,
               "Listing"."createdAt" DESC,
               "Listing"."id" DESC
      LIMIT ${fetchCount}
    `
    : await prisma.$queryRaw<FeedRow[]>`
      SELECT
        "Listing"."id",
        "Listing"."slug",
        "Listing"."title",
        "Listing"."price",
        "Listing"."condition",
        "Listing"."negotiable",
        "Listing"."hostel",
        "Listing"."createdAt",
        (SELECT li."publicId" FROM "ListingImage" li
          WHERE li."listingId" = "Listing"."id"
          ORDER BY li."sortOrder" ASC, li."id" ASC
          LIMIT 1) AS "coverPublicId",
      (SELECT COUNT(*)::int FROM "ListingImage" li
        WHERE li."listingId" = "Listing"."id") AS "imageCount",
        (SELECT COUNT(*)::int FROM "ListingImage" li
          WHERE li."listingId" = "Listing"."id") AS "imageCount"
      FROM "Listing"
      WHERE "Listing"."deletedAt" IS NULL
        AND "Listing".status = 'AVAILABLE'
        AND (${category}::"ListingCategory" IS NULL
             OR "Listing"."category" = ${category}::"ListingCategory")
        AND (${hostel}::"Hostel" IS NULL
             OR "Listing"."hostel" = ${hostel}::"Hostel")
        AND (${condition}::"Condition" IS NULL
             OR "Listing"."condition" = ${condition}::"Condition")
        AND (${minPaise}::int IS NULL OR "Listing"."price" >= ${minPaise})
        AND (${maxPaise}::int IS NULL OR "Listing"."price" <= ${maxPaise})
        AND (${cursor?.c ?? null}::timestamptz IS NULL
             OR ("Listing"."createdAt", "Listing"."id")
                   < (${cursor?.c ?? null}::timestamptz,
                      ${cursor?.id ?? null}::text))
      ORDER BY "Listing"."createdAt" DESC,
               "Listing"."id" DESC
      LIMIT ${fetchCount}
    `;

  const items = toCards(rows.slice(0, fetchCount - 1));

  let nextCursor: string | null = null;
  if (rows.length === fetchCount) {
    // The lookahead row exists — the boundary is the LAST SHOWN row, so the next page
    // starts strictly after it and the lookahead becomes its first row.
    const boundary = rows[fetchCount - 2];
    const hostelMatch: 0 | 1 =
      viewerHostel && boundary.hostel === viewerHostel ? 1 : 0;
    nextCursor = encodeCursor(boundary, hostelMatch);
  }

  return { items, nextCursor };
}

/**
 * The ranked full-text search feed (DISC-03): the trigger-maintained weighted A/B
 * tsvector (title A, description B — live from the 03-01 trigger migration, partial GIN
 * on exactly this WHERE invariant) queried with websearch_to_tsquery + ts_rank, ordered
 * rank DESC with the id DESC tiebreak, and paged by the (rank, id) row-value keyset —
 * skip-free under concurrent inserts (DISC-04) because both components are immutable
 * per row. websearch_to_tsquery('english', q) parses ALL user input — "quoted phrases",
 * OR, -exclusion — and never raises a syntax error on junk; q rides a bound parameter
 * (tagged template), never concatenated (T-03-12). Rank ordering replaces the
 * hostel-first interleave whenever q is present (A6); the enum/price filters compose
 * with search. Blank/whitespace q normalizes to the browse path (Pitfall 2 — an empty
 * search box never yields a fake zero-result search), so this function keeps the same
 * call signature as browseFeed and is safe to call with any validated FeedQuery.
 * `limit` (fetch size, min 2) exists for tests; callers default to the UI-SPEC page.
 */
export async function searchFeed(
  params: FeedQuery & { viewerHostel: string | null; limit?: number },
): Promise<FeedResponse> {
  // DISC-03 empty guard (Pitfall 2): a blank/whitespace q IS the browse path — no
  // @@ predicate, no rank ordering, never a zero-row "search" (feedQuerySchema already
  // trims at the edge; the repo re-trims on entry so direct consumers are guarded too).
  const q = (params.q ?? "").trim();
  if (q === "") return browseFeed(params);

  const fetchCount = Math.max(2, params.limit ?? DEFAULT_FETCH);
  const category = params.category ?? null;
  const hostel = params.hostel ?? null;
  const condition = params.condition ?? null;
  const minPaise = params.min != null ? params.min * 100 : null;
  const maxPaise = params.max != null ? params.max * 100 : null;
  // Search keyset consumes only search-shaped tokens ({ r, id }) — a browse token
  // carried onto a fresh search starts at page 1 (see the file-header invariant).
  const cursor: CursorPayload | null =
    params.cursor && "r" in params.cursor ? params.cursor : null;

  const rows = await prisma.$queryRaw<SearchFeedRow[]>`
    SELECT
      "Listing"."id",
      "Listing"."slug",
      "Listing"."title",
      "Listing"."price",
      "Listing"."condition",
      "Listing"."negotiable",
      "Listing"."hostel",
      "Listing"."createdAt",
      ts_rank("Listing"."search", query)::float8 AS rank,
      (SELECT li."publicId" FROM "ListingImage" li
        WHERE li."listingId" = "Listing"."id"
        ORDER BY li."sortOrder" ASC, li."id" ASC
        LIMIT 1) AS "coverPublicId",
      (SELECT COUNT(*)::int FROM "ListingImage" li
        WHERE li."listingId" = "Listing"."id") AS "imageCount"
    FROM "Listing", websearch_to_tsquery('english', ${q}) AS query
    WHERE "Listing"."deletedAt" IS NULL
      AND "Listing".status = 'AVAILABLE'
      AND "Listing"."search" @@ query
      AND (${category}::"ListingCategory" IS NULL
           OR "Listing"."category" = ${category}::"ListingCategory")
      AND (${hostel}::"Hostel" IS NULL
           OR "Listing"."hostel" = ${hostel}::"Hostel")
      AND (${condition}::"Condition" IS NULL
           OR "Listing"."condition" = ${condition}::"Condition")
      AND (${minPaise}::int IS NULL OR "Listing"."price" >= ${minPaise})
      AND (${maxPaise}::int IS NULL OR "Listing"."price" <= ${maxPaise})
      AND (${cursor?.r ?? null}::float8 IS NULL
           OR (ts_rank("Listing"."search", query)::float8, "Listing"."id")
                 < (${cursor?.r ?? null}::float8, ${cursor?.id ?? null}::text))
    ORDER BY rank DESC, "Listing"."id" DESC
    LIMIT ${fetchCount}
  `;

  const items = toCards(rows.slice(0, fetchCount - 1));

  let nextCursor: string | null = null;
  if (rows.length === fetchCount) {
    // The lookahead row exists — the boundary is the LAST SHOWN row; the next page
    // starts strictly after the (rank, id) cut and the lookahead becomes its first row.
    nextCursor = encodeSearchCursor(rows[fetchCount - 2]);
  }

  return { items, nextCursor };
}

// --- Detail + mine reads (03-05, LIST-04 / LIST-01) ------------------------------------

/** "More from this seller" page size (UI-SPEC: up to 6 other listings). */
const MORE_FROM_SELLER_COUNT = 6;

/**
 * Structural input of the card projection — a Prisma Listing row with its images
 * already ordered by sortOrder asc (both detail and mine queries include them so).
 * PG enum columns arrive as the generated string-literal unions, matching the shared
 * contract's value sets (documented duplication — profile.ts precedent).
 */
interface CardRow {
  slug: string;
  title: string;
  price: number;
  condition: "NEW" | "LIKE_NEW" | "GOOD" | "FAIR";
  negotiable: boolean;
  hostel: "BH1" | "BH2" | "BH3" | "BH4" | "GH";
  createdAt: Date;
  images: { publicId: string; sortOrder: number }[];
}

/** Wire card projection — cover = first image by sortOrder (D-06), null when bare.
 * imageCount (UI-01, 10-UI-SPEC §The One Sanctioned Wire Extension): the images
 * relation is already included and sortOrder-ordered, so the count is its length; a
 * 0-image row omits the field (the schema pins min(1) — absent, never zero). */
function toCard(row: CardRow): ListingCard {
  return {
    slug: row.slug,
    title: row.title,
    price: row.price,
    condition: row.condition,
    negotiable: row.negotiable,
    hostel: row.hostel,
    coverPublicId: row.images[0]?.publicId ?? null,
    createdAt: row.createdAt.toISOString(),
    ...(row.images.length > 0 ? { imageCount: row.images.length } : {}),
  };
}

/**
 * The listing detail read (LIST-04, widened 04-01 per D-05): slug-keyed with the seller
 * join and the image gallery ordered by sortOrder, mapped into the shared
 * listingDetailSchema input shape. The WHERE carries ONLY { slug, deletedAt: null } —
 * non-AVAILABLE rows (RESERVED/SOLD/ARCHIVED) ARE served with their real status so a
 * direct link (or saved-page/recently-viewed entry) always renders, while missing and
 * tombstoned slugs still answer the same 404 NOT_FOUND (prohibition 3 — no existence
 * leak between the two remaining cases). moreFromSeller is a second indexed query
 * (sellerId, createdAt desc — see the schema's @@index comment): up to 6 OTHER AVAILABLE
 * listings by the same seller in recency order — the strip stays AVAILABLE-only (D-05),
 * never widens with the detail. findFirst, not findUnique — slug uniqueness is the
 * partial SQL index Prisma cannot see (foundation.db.test precedent). The 05-01 A5
 * widening appends viewerRoomId (the buyer-viewer's existing chat room for this
 * listing, else null) — additive, consumed by the Phase 5 detail CTA.
 */
export async function getListingBySlug(
  slug: string,
  viewerId: string | null,
): Promise<ListingDetail> {
  const listing = await prisma.listing.findFirst({
    where: { slug, deletedAt: null },
    include: {
      seller: true,
      images: { orderBy: { sortOrder: "asc" } },
    },
  });
  if (!listing) {
    throw new AppError(404, "NOT_FOUND", "Listing not found.");
  }
  // A5 (05-01): the viewer's existing room for this listing when they are the buyer —
  // one indexed lookup; anonymous/roomless viewers and sellers get null.
  const viewerRoomId = viewerId
    ? ((await findViewerRoomForListing(listing.id, viewerId))?.id ?? null)
    : null;
  const moreRows = await prisma.listing.findMany({
    where: {
      sellerId: listing.sellerId,
      id: { not: listing.id },
      status: "AVAILABLE",
      deletedAt: null,
    },
    orderBy: { createdAt: "desc" },
    take: MORE_FROM_SELLER_COUNT,
    include: { images: { orderBy: { sortOrder: "asc" } } },
  });
  return {
    ...toCard(listing),
    // 05-04: the detail payload carries the listing's DB id — the Chat CTA's
    // create-or-return POST (/api/chats { listingId }) is id-keyed.
    id: listing.id,
    description: listing.description,
    category: listing.category,
    status: listing.status, // the REAL status value — 04-01 widened the shared contract (Pitfall 8)
    images: listing.images.map((image) => ({
      publicId: image.publicId,
      sortOrder: image.sortOrder,
    })),
    seller: {
      // 06-01 (SAFE-01): the seller's DB id — the Report-seller trigger's USER target
      // (D-05). Detail-only additive widening (05-01 id/viewerRoomId precedent);
      // carried by the row's own FK (identical to the joined relation's id).
      id: listing.sellerId,
      displayName: listing.seller.displayName,
      hostel: listing.seller.hostel,
      batch: listing.seller.batch,
      memberSince: listing.seller.createdAt.toISOString(),
    },
    isOwner: listing.sellerId === viewerId,
    updatedAt: listing.updatedAt.toISOString(),
    moreFromSeller: moreRows.map((row) => toCard(row)),
    viewerRoomId,
  };
}

/**
 * GET /mine (LIST-01, 03-05; status stamps 04-01; moderation widening 06-03/D-09):
 * the caller's own listings, newest first, through the feed contract. WR-04:
 * keyset-paginated on (createdAt, id) like every other feed read — the old "bounded by
 * the D-07 daily cap" comment was wrong (a per-day POST cap is not a lifetime bound).
 * Same 24-shown + 1-lookahead page; the token's h is 0 (no hostel interleave on the
 * mine feed). No status filter: the seller sees their own RESERVED/SOLD/ARCHIVED rows
 * too, and the SELECT fetches "status" so each card carries the CURRENT status
 * (D-05's mine widening) — the seller grid stamps non-AVAILABLE cards and offers the
 * legal transitions. Tombstone widening (Pitfall 3): rows surface ONLY when live
 * (deletedAt IS NULL) OR moderator-removed (moderatedAt IS NOT NULL) — seller-deleted
 * rows stay hidden (Phase 3 vanish semantics intact) while takedowns stay
 * owner-visible with the moderatorRemoved marker the 06-05 "Taken down" stamp renders
 * on. The browse/search SELECTs stay status-free and marker-free (D-05 zero feed
 * churn) and keep the bare tombstone predicate (T-03-07).
 */
export async function getMyListings(
  userId: string,
  cursor?: CursorPayload | null,
  limit?: number,
): Promise<FeedResponse> {
  const fetchCount = Math.max(2, limit ?? DEFAULT_FETCH);
  // Mine consumes only browse-shaped tokens ({ c, id, h } with h constant 0) —
  // a search token carried onto the mine path starts at page 1 (same guard as
  // the browse branch).
  const cur: CursorPayload | null = cursor && "c" in cursor ? cursor : null;
  const rows = await prisma.$queryRaw<FeedRow[]>`
    SELECT
      "Listing"."id",
      "Listing"."slug",
      "Listing"."title",
      "Listing"."price",
      "Listing"."condition",
      "Listing"."negotiable",
      "Listing"."hostel",
      "Listing"."createdAt",
      "Listing"."status",
      ("Listing"."moderatedAt" IS NOT NULL) AS "moderatorRemoved",
      (SELECT li."publicId" FROM "ListingImage" li
        WHERE li."listingId" = "Listing"."id"
        ORDER BY li."sortOrder" ASC, li."id" ASC
        LIMIT 1) AS "coverPublicId",
      (SELECT COUNT(*)::int FROM "ListingImage" li
        WHERE li."listingId" = "Listing"."id") AS "imageCount"
    FROM "Listing"
    WHERE "Listing"."sellerId" = ${userId}
      AND ("Listing"."deletedAt" IS NULL OR "Listing"."moderatedAt" IS NOT NULL)
      AND (${cur?.c ?? null}::timestamptz IS NULL
           OR ("Listing"."createdAt", "Listing"."id")
                 < (${cur?.c ?? null}::timestamptz,
                    ${cur?.id ?? null}::text))
    ORDER BY "Listing"."createdAt" DESC,
             "Listing"."id" DESC
    LIMIT ${fetchCount}
  `;

  const items = toCards(rows.slice(0, fetchCount - 1));

  let nextCursor: string | null = null;
  if (rows.length === fetchCount) {
    // Lookahead row exists — the boundary is the LAST SHOWN row, so the next
    // page starts strictly after it (same contract as the browse feed).
    const boundary = rows[fetchCount - 2];
    nextCursor = encodeCursor(boundary, 0);
  }

  return { items, nextCursor };
}

// --- Batch sweep flips (04-01, WORK-02/D-01/D-02) ---------------------------------------
// The seam 04-03's maintenance-worker processors consume — and the ONLY status writers
// besides transitionListing. Both follow the house conditional-mutation discipline
// (refreshToken.repo.ts): NO unconditional writes — the WHERE predicate is the atomic
// backstop, so a sweep racing a seller transition (or another sweep) serializes on the
// row lock; losers match 0 rows and no-op SILENTLY (sweeps never 409 anyone — D-01).
// Every flip stamps statusChangedAt, keeping the D-02 RESERVED clock truthful.

/**
 * WORK-02 expiry sweep flip: AVAILABLE rows past their expiresAt TTL → ARCHIVED.
 * RESERVED/SOLD/ARCHIVED rows are NEVER sweep targets (D-01 — the transition table has
 * no sweep edge for them: zombie RESERVED is unreserveStale's job; SOLD/ARCHIVED are
 * seller-owned states). Tombstoned rows are invisible. count 0 is a silent no-op.
 */
export async function archiveExpired(now: Date) {
  return prisma.listing.updateMany({
    where: { status: "AVAILABLE", expiresAt: { lt: now }, deletedAt: null },
    data: { status: "ARCHIVED", statusChangedAt: now },
  });
}

/**
 * D-02 auto-unreserve sweep flip: RESERVED rows left stale past the cutoff →
 * AVAILABLE. The clock is statusChangedAt — NEVER updatedAt, which D-04 edits pollute
 * (the whole reason the column exists). RESERVED_STALE_DAYS = 7 is resolved by the
 * CALLER (04-03's scheduler), not hard-coded here — this seam stays policy-free.
 * Tombstoned rows are invisible. count 0 is a silent no-op.
 */
export async function unreserveStale(now: Date, cutoff: Date) {
  return prisma.listing.updateMany({
    where: {
      status: "RESERVED",
      statusChangedAt: { lt: cutoff },
      deletedAt: null,
    },
    data: { status: "AVAILABLE", statusChangedAt: now },
  });
}
