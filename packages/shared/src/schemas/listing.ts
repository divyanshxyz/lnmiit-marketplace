import { z } from "zod";

// Listing contract (DISC-01..05, LIST-01; Phase 4 status lifecycle LIST-05/06) —
// consumed by GET /api/listings (03-01), the create/edit forms and feed UI
// (03-02..03-05), the detail response (03-05), and the status transition endpoint
// (PATCH /:slug/status, 04-01).
// OWNERSHIP RULE: this shared package is the SOLE owner of the category/condition/
// hostel/status value sets and their display labels — the client derives select
// options from `schema.shape.x.options` and label maps from the exported records
// (02-05 precedent); the Prisma schema deliberately duplicates the enum VALUES for
// storage (profile.ts precedent). Price is INTEGER PAISE end-to-end (schema: "integer
// paise — never float"); feed min/max filter params arrive in RUPEES and the server
// converts ×100 before SQL.

/** The 9-value campus category taxonomy (UI-SPEC final table — closed set). */
export const categoryEnum = z.enum([
  "CYCLES",
  "TEXTBOOKS",
  "ROOM_ESSENTIALS",
  "COOLERS_FANS",
  "ELECTRONICS",
  "LAB_GEAR",
  "SPORTS",
  "TICKETS_EVENTS",
  "MISC",
]);

export const conditionEnum = z.enum(["NEW", "LIKE_NEW", "GOOD", "FAIR"]);

export const hostelEnum = z.enum(["BH1", "BH2", "BH3", "BH4", "GH"]);

/**
 * The 4-value listing lifecycle (D-03 transition table; Prisma's ListingStatus enum
 * duplicates the values for storage). AVAILABLE stays the only feed-visible value (D-05);
 * the other three surface on detail/mine/saved reads and as card stamps.
 */
export const listingStatusEnum = z.enum([
  "AVAILABLE",
  "RESERVED",
  "SOLD",
  "ARCHIVED",
]);

/** Display labels for status stamps — keyed by listingStatusEnum values. */
export const STATUS_LABELS: Record<
  z.infer<typeof listingStatusEnum>,
  string
> = {
  AVAILABLE: "Available",
  RESERVED: "Reserved",
  SOLD: "Sold",
  ARCHIVED: "Archived",
};

/** PATCH /api/listings/:slug/status body (LIST-05): the requested target status. */
export const listingStatusTransitionSchema = z.object({
  target: listingStatusEnum,
});

/** Display labels for the category chips — keyed by categoryEnum values. */
export const CATEGORY_LABELS: Record<z.infer<typeof categoryEnum>, string> = {
  CYCLES: "Cycles",
  TEXTBOOKS: "Textbooks",
  ROOM_ESSENTIALS: "Room essentials",
  COOLERS_FANS: "Coolers & fans",
  ELECTRONICS: "Electronics",
  LAB_GEAR: "Lab gear",
  SPORTS: "Sports",
  TICKETS_EVENTS: "Tickets & events",
  MISC: "Other",
};

/** Display labels for the condition chips — keyed by conditionEnum values. */
export const CONDITION_LABELS: Record<z.infer<typeof conditionEnum>, string> = {
  NEW: "New",
  LIKE_NEW: "Like New",
  GOOD: "Good",
  FAIR: "Fair",
};

// LIST-01 create body (UI-SPEC S4 contract bounds): title ≤80, description ≤2000,
// 1..8 images in the signed `listings/` folder, price integer paise with 0 = "Free".
const listingBodySchema = z.object({
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(2000),
  category: categoryEnum,
  price: z.number().int().min(0).max(999_999_900), // integer paise; ₹0 renders "Free"
  condition: conditionEnum,
  negotiable: z.boolean().default(false),
  hostel: hostelEnum,
  imagePublicIds: z
    .array(z.string().regex(/^listings\/[A-Za-z0-9_-]+$/))
    .min(1)
    .max(8),
});

export const listingCreateSchema = listingBodySchema;

// PUT carries the full ordered body this phase — exported as a SEPARATE name so a
// future LIST-02 divergence (edit vs create rules) has a seam without renaming call sites.
export const listingUpdateSchema = listingBodySchema;

/**
 * The opaque keyset cursor: base64url JSON encoding the last shown row of the previous
 * page. Two shapes, discriminated by which keys the payload carries — browse tokens
 * `{ c: createdAt ISO, id, h: 0|1 }` (03-01) and ranked-search tokens `{ r: rank, id }`
 * (03-03). A token that does not decode (garbage, wrong shape) FAILS validation — it is
 * never silently treated as "page 1" (DISC-04). The transform yields the decoded payload
 * so the repository consumes it without a second decode implementation.
 */
export const cursorSchema = z
  .string()
  .max(512)
  .transform((raw, ctx) => {
    try {
      // base64url → base64 (charset swap + re-pad) — atob is browser- and Node-safe.
      const base64 = raw.replace(/-/g, "+").replace(/_/g, "/");
      const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
      const json: unknown = JSON.parse(atob(padded));
      const payload = z
        .union([
          z.object({
            // WR-02: a shape-valid cursor with a non-timestamp c reached the
            // SQL ::timestamptz cast and returned 500 — validate the value
            // here so garbage cursors 422 at the contract boundary.
            c: z
              .string()
              .min(1)
              .refine((v) => !Number.isNaN(Date.parse(v)), {
                message: "Cursor boundary is not a valid timestamp",
              }), // boundary row createdAt (ISO)
            id: z.string().min(1), // boundary row id — the unique tiebreak
            h: z.union([z.literal(0), z.literal(1)]), // hostelMatch flag at the boundary
          }),
          z.object({
            r: z.number(), // boundary row ts_rank (float8)
            id: z.string().min(1), // boundary row id — the unique tiebreak
          }),
        ])
        .parse(json);
      return payload;
    } catch {
      ctx.addIssue({ code: "custom", message: "Malformed cursor" });
      return z.NEVER;
    }
  });

/** GET /api/listings query params (D-04 URL-addressable filter state). */
export const feedQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  category: categoryEnum.optional(),
  hostel: hostelEnum.optional(),
  condition: conditionEnum.optional(),
  // WR-02: bounded at the int4 paise ceiling (×100 must stay < 2^31) — an
  // unbounded rupee value overflowed the SQL ::int cast and returned 500.
  min: z.coerce.number().int().min(0).max(21474836).optional(), // RUPEES — server converts ×100
  max: z.coerce.number().int().min(0).max(21474836).optional(), // RUPEES — server converts ×100
  cursor: cursorSchema.optional(),
});

/** One feed card (D-02 lean contents) — the shape both the API and the UI share. */
export const listingCardSchema = z.object({
  slug: z.string(),
  title: z.string(),
  price: z.number().int(), // integer paise
  condition: conditionEnum,
  negotiable: z.boolean(),
  hostel: hostelEnum,
  coverPublicId: z.string().nullable(), // null = no images attached
  createdAt: z.string(), // ISO timestamp
  // OPTIONAL (D-05 zero feed churn): browse/search projections omit status so feed
  // payloads stay byte-identical to Phase 3; mine/saved projections carry it so the
  // seller grid and saved page can stamp cards and offer transitions (04-01).
  status: listingStatusEnum.optional(),
  // Phase 6 (D-09, 06-01): mine-only takedown marker — the widened /mine read sets it
  // ONLY on moderator-removed rows (Listing.moderatedAt IS NOT NULL); feed/search
  // projections omit it and seller-deleted rows never carry it (Pitfall 3: the
  // "Taken down" stamp renders on the marker, never on deletedAt alone).
  moderatorRemoved: z.boolean().optional(),
  // Phase 10 (UI-01, 10-UI-SPEC §The One Sanctioned Wire Extension): the phase's ONE
  // sanctioned wire extension — a display-only photo count projected by the feed/
  // mine/saved/detail-card queries from the DB's ListingImage relation (COUNT subquery /
  // images.length — server-derived, never client-computed). ADDITIVE OPTIONAL: stale
  // payloads without it parse unchanged (zero churn), and the field is ABSENT when a row
  // has no images — min(1) means the server never emits 0. It changes no cache key, no
  // mutation, no route (a SELECT projection of data the DB already holds), and the
  // client trusts it for nothing but the >1 photo-count chip.
  imageCount: z.number().int().min(1).optional(),
});

/** The feed wire response: one page of cards + the opaque next-page cursor. */
export const feedResponseSchema = z.object({
  items: z.array(listingCardSchema),
  nextCursor: z.string().nullable(),
});

/** GET /api/listings/:slug detail (03-05) — card fields plus the full page payload. */
export const listingDetailSchema = listingCardSchema.extend({
  // Phase 5 (05-04): the listing's DB id — the Chat CTA's create-or-return POST
  // (/api/chats { listingId }) is id-keyed server-side, and the slug-keyed card
  // projection cannot build it. ADDITIVE: only the detail payload carries it —
  // feed/search/mine projections stay untouched (D-05 zero feed churn).
  id: z.string().min(1),
  description: z.string(),
  category: categoryEnum,
  status: listingStatusEnum, // widened 04-01 (D-05): detail serves non-AVAILABLE rows with the real value
  images: z.array(
    z.object({ publicId: z.string(), sortOrder: z.number().int() }),
  ),
  seller: z.object({
    // Phase 6 (SAFE-01, 06-01): the seller's DB id — the Report-seller trigger's USER
    // target (D-05). ADDITIVE: only the detail payload carries it — feed/search/mine
    // projections stay untouched (the 05-01 id/viewerRoomId additive precedent).
    id: z.string().min(1),
    displayName: z.string().nullable(),
    hostel: hostelEnum.nullable(),
    batch: z.number().int().nullable(),
    memberSince: z.string(), // ISO timestamp
  }),
  isOwner: z.boolean(),
  updatedAt: z.string(), // ISO timestamp
  moreFromSeller: z.array(listingCardSchema),
  // Phase 5 (Research A5, consumed by the 05-04 Chat CTA's S3 visibility rule): the
  // viewer's EXISTING chat-room id for this listing (server-derived — the viewer is the
  // BUYER of the room), else null. ADDITIVE: only the detail payload carries it —
  // feed/search/mine projections stay untouched (D-05 zero feed churn).
  viewerRoomId: z.string().nullable(),
});

/**
 * One saved item (FAV-02, 04-02): a card + the listing's CURRENT status + savedAt.
 * Status is REQUIRED here (overrides the card's optional) — the saved page stamps every
 * card, and SOLD/ARCHIVED favorites stay listed with their real value (the literal
 * FAV-02). savedAt is the Favorite row's createdAt (most-recently-saved ordering data).
 */
export const savedListingSchema = listingCardSchema.extend({
  status: listingStatusEnum,
  savedAt: z.string(), // ISO timestamp
});

/**
 * GET /api/favorites wire response (FAV-02): FULL fetch, no cursor — campus-scale
 * volume and UI-SPEC S6 has no Load-more (04-02 planner resolution; keyset revisited
 * only if favorites grow past a few hundred rows).
 */
export const savedListingsResponseSchema = z.object({
  items: z.array(savedListingSchema),
});

/**
 * GET /api/favorites/ids wire response (FAV-02): the light slug snapshot the feed/
 * detail hearts pre-check (04-05 wires it into ListingCard — one query drives all
 * hearts; hearts render unsaved+disabled while it loads).
 */
export const favoriteIdsResponseSchema = z.object({
  slugs: z.array(z.string()),
});

export type ListingCreate = z.infer<typeof listingCreateSchema>;
export type ListingUpdate = z.infer<typeof listingUpdateSchema>;
export type FeedQuery = z.infer<typeof feedQuerySchema>;
export type ListingCard = z.infer<typeof listingCardSchema>;
export type FeedResponse = z.infer<typeof feedResponseSchema>;
export type ListingDetail = z.infer<typeof listingDetailSchema>;
export type ListingStatus = z.infer<typeof listingStatusEnum>;
export type ListingStatusTransition = z.infer<
  typeof listingStatusTransitionSchema
>;
export type SavedListing = z.infer<typeof savedListingSchema>;
export type SavedListingsResponse = z.infer<typeof savedListingsResponseSchema>;
export type FavoriteIdsResponse = z.infer<typeof favoriteIdsResponseSchema>;

// Signed direct upload (LIST-01, D-05) — the ONLY payload shape crossing the signature
// wire (03-04 POST /api/uploads/signature → 03-07's browser XHR upload). Mirrors the
// server's signed params exactly: folder + formats are SERVER-CHOSEN scope (T-03-02),
// and the CLOUDINARY_API_SECRET is structurally absent — the client gets cloud name +
// key + signature only (T-03-05). folder is a z.literal so the scope can never drift.
export const uploadSignatureResponseSchema = z.object({
  cloudName: z.string().min(1),
  apiKey: z.string().min(1),
  timestamp: z.number().int().positive(), // unix seconds — signature valid 1 hour
  folder: z.literal("listings"),
  allowedFormats: z.array(z.string()).min(1),
  // G-3-2 (UAT revision of WR-03): NOT part of the signature — Cloudinary
  // excludes max_file_size from the upload string-to-sign, so signing it
  // guarantees a 401 on every upload. Response-only: feeds the client's 5MB
  // pre-check; the enforced caps are the client pre-check + daily issuance.
  maxFileSize: z.number().int().positive(),
  signature: z.string().min(1),
  uploadUrl: z.url(),
});

export type UploadSignature = z.infer<typeof uploadSignatureResponseSchema>;
