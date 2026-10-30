import type { FeedQuery, FeedResponse } from "@lnm/shared";
import { prisma } from "../lib/prisma";

// Listing feed data access (03-01, DISC-02/04/05): the raw-SQL keyset browse feed.
// Invariants:
// - EVERY query filters "deletedAt" IS NULL AND status = 'AVAILABLE' — tombstoned and
//   non-AVAILABLE rows never surface (T-03-07). This phase everything is AVAILABLE;
//   Phase 4's state machine widens the surfaced set, never this WHERE clause.
// - Keyset tuples always end in the unique id — ((hostelMatch,) createdAt, id) row-value
//   comparison cannot merge, skip, or duplicate rows at the boundary (DISC-04); every
//   component is immutable per row, so inserts never shift later pages.
// - q is never string-concatenated: $queryRaw tagged templates only, every value a
//   parameter (T-03-01). Blank/whitespace q normalizes to the browse path, never an FTS
//   path (Pitfall 2 guard). The ranked-search branch replaces the browse ordering in
//   03-03; until then every input is served by the browse path.
// - LIMIT fetches one LOOKAHEAD row beyond the shown page: nextCursor is emitted only
//   when that row exists, so the client can never fetch an empty next page (UI-SPEC:
//   24 lean cards per page; default 25 = 24 shown + 1 lookahead).
// - Cursor payloads arrive already decoded by cursorSchema (feedQuerySchema stashed on
//   req.validated by validate()) — this file only ENCODES opaque tokens.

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
}

type CursorPayload = NonNullable<FeedQuery["cursor"]>;

/** Opaque base64url token over the boundary row — { c: createdAt ISO, id, h } . */
function encodeCursor(row: FeedRow, hostelMatch: 0 | 1): string {
  return Buffer.from(
    JSON.stringify({
      c: row.createdAt.toISOString(),
      id: row.id,
      h: hostelMatch,
    }),
  ).toString("base64url");
}

/**
 * The browse feed: filters (category/hostel/condition enums + inclusive rupee price
 * range), hostel-first interleave when the viewer is logged in (A6: applies whenever q
 * is absent — ranked search replaces it in 03-03), plain recency for anonymous, and a
 * stable keyset page. `limit` (fetch size, min 2) exists for tests; callers default to
 * the UI-SPEC 24-shown page.
 */
export async function browseFeed(
  params: FeedQuery & { viewerHostel: string | null; limit?: number },
): Promise<FeedResponse> {
  const fetchCount = Math.max(2, params.limit ?? DEFAULT_FETCH);
  // DISC-03 empty guard (Pitfall 2): a blank/whitespace q must never reach an FTS path.
  // This plan's implementation IS the browse path for every input — the ranked-search
  // branch that consumes a non-blank q lands in 03-03, which re-enters at this same
  // normalization point (feedQuerySchema already trims; the repo re-trims on entry).
  const category = params.category ?? null;
  const hostel = params.hostel ?? null;
  const condition = params.condition ?? null;
  // Feed filters arrive in RUPEES; the DB stores integer PAISE — convert before SQL.
  const minPaise = params.min != null ? params.min * 100 : null;
  const maxPaise = params.max != null ? params.max * 100 : null;
  const cursor: CursorPayload | null = params.cursor ?? null;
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
          LIMIT 1) AS "coverPublicId"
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
          LIMIT 1) AS "coverPublicId"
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

  const items = rows.slice(0, fetchCount - 1).map((row) => ({
    slug: row.slug,
    title: row.title,
    price: row.price,
    condition: row.condition,
    negotiable: row.negotiable,
    hostel: row.hostel,
    coverPublicId: row.coverPublicId,
    createdAt: row.createdAt.toISOString(),
  }));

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
