import { Router } from "express";
import { z } from "zod";
import {
  cursorSchema,
  feedQuerySchema,
  feedResponseSchema,
  listingCreateSchema,
  listingDetailSchema,
  listingStatusTransitionSchema,
  listingUpdateSchema,
  type FeedQuery,
  type ListingCreate,
  type ListingStatusTransition,
  type ListingUpdate,
} from "@lnm/shared";
import { validate } from "../middleware/validate";
import { optionalAuth } from "../middleware/optionalAuth";
import { requireAuth } from "../middleware/requireAuth";
import {
  browseFeed,
  getListingBySlug,
  getMyListings,
  searchFeed,
} from "../../repositories/listing.repo";
import * as listingService from "../../services/listing.service";

// Listings routes (03-01 browse + 03-03 search feeds, DISC-01..05; 03-05 seller CRUD,
// LIST-01/02/03/04; 04-01 status transition PATCH, LIST-05/06): the anonymous-capable
// feed plus the ownership-keyed data plane.
// GET / rides optionalAuth (anonymous is valid — D-03) + validate(feedQuerySchema,
// "query") whose parsed data the controller reads from req.validated.query (WR-02:
// req.query is never assigned). The controller branches on the TRIMMED q (DISC-03):
// non-blank q takes the ranked-search path (rank ordering replaces the hostel-first
// interleave, A6); blank/absent q stays on browse — searchFeed re-normalizes too, so
// the Pitfall 2 guard holds at both layers.
// MUTATIONS (POST/PUT/DELETE) carry requireAuth and key EVERYTHING on req.user.id —
// never the request body (T-02-14); foreign/tombstoned targets answer 404 NOT_FOUND,
// never 403 (no existence leak). GET /:slug rides optionalAuth: isOwner is projected
// true only for the seller. Responses parse through the shared contracts; controllers
// stay try/catch-free (Express 5 forwards to the centralized errorHandler).
// ROUTE ORDER IS CONTRACT: /mine is declared BEFORE /:slug — Express matches in
// declaration order, so /api/listings/mine must never be swallowed by the slug param.
export const listingsRouter = Router();

// DELETE acknowledgement (LIST-03): the smallest shared-contract-compliant body — a
// literal { ok: true }, parsed before sending. Declared here rather than in the shared
// package because 03-05 leaves the @lnm/shared barrel untouched; a future plan that
// needs the shape client-side moves it there additively.
const listingDeleteResponseSchema = z.object({ ok: z.literal(true) });

listingsRouter.get(
  "/",
  optionalAuth(),
  validate(feedQuerySchema, "query"),
  async (req, res) => {
    const query = req.validated!.query as FeedQuery;
    const params = { ...query, viewerHostel: req.user?.hostel ?? null };
    const feed = (query.q ?? "").trim()
      ? await searchFeed(params)
      : await browseFeed(params);
    res.json(feedResponseSchema.parse(feed));
  },
);

// LIST-01 (03-05): create — requireAuth + the shared create schema at the edge; the
// service owns the D-07 cap, the scope re-assertion, and the slug ladder. The 201
// body is the FULL detail contract (the service returns the created row; the detail
// is composed here by the same repo read GET /:slug serves).
listingsRouter.post(
  "/",
  requireAuth(),
  validate(listingCreateSchema, "body"),
  async (req, res) => {
    const data = req.validated!.body as ListingCreate;
    const created = await listingService.createListing(req.user!.id, data);
    const detail = await getListingBySlug(created.slug, req.user!.id);
    res.status(201).json(listingDetailSchema.parse(detail));
  },
);

// The caller's own listings (LIST-01) — newest first, keyset-paginated (WR-04:
// a per-day POST cap is not a lifetime bound) on the same (createdAt, id) tuple
// as the browse feed; the cursor rides the validated shared contract. Declared
// BEFORE /:slug: Express matches in declaration order.
listingsRouter.get(
  "/mine",
  requireAuth(),
  validate(z.object({ cursor: cursorSchema.optional() }), "query"),
  async (req, res) => {
    const { cursor } = req.validated!.query as {
      cursor?: FeedQuery["cursor"];
    };
    const feed = await getMyListings(req.user!.id, cursor ?? null);
    res.json(feedResponseSchema.parse(feed));
  },
);

// LIST-04 detail: optionalAuth (anonymous browse is valid — D-03); viewerId feeds the
// isOwner projection (true only for the seller). Missing/tombstoned/non-AVAILABLE
// slugs all answer the same 404 from the repo read (prohibition 3).
// String() coerces Express 5's widened params type (string | string[] for repeated
// params) — a single-segment named param is always a string at runtime.
listingsRouter.get("/:slug", optionalAuth(), async (req, res) => {
  const detail = await getListingBySlug(
    String(req.params.slug),
    req.user?.id ?? null,
  );
  res.json(listingDetailSchema.parse(detail));
});

// LIST-02 edit: requireAuth + the shared update schema; the service keys ownership
// inside the WHERE and never regenerates the slug (Pitfall 8). Returns the re-read
// detail.
listingsRouter.put(
  "/:slug",
  requireAuth(),
  validate(listingUpdateSchema, "body"),
  async (req, res) => {
    const data = req.validated!.body as ListingUpdate;
    const detail = await listingService.updateListing(
      req.user!.id,
      String(req.params.slug),
      data,
    );
    res.json(listingDetailSchema.parse(detail));
  },
);

// LIST-03 delete: the tombstone — 200 { ok: true } on success, 404 for a
// foreign/already-deleted slug (idempotent by construction). Cloudinary assets are
// kept (tombstone pattern).
listingsRouter.delete("/:slug", requireAuth(), async (req, res) => {
  await listingService.deleteListing(req.user!.id, String(req.params.slug));
  res.status(200).json(listingDeleteResponseSchema.parse({ ok: true }));
});

// LIST-05/06 (04-01): the seller status transition — requireAuth + the shared
// { target } schema at the edge; the service owns the D-03 transition table, the
// race backstop (ownership + current status INSIDE the conditional WHERE, T-04-01),
// and the relist gate. Declared near PUT/DELETE: PATCH is a distinct verb and the
// path is deeper than /:slug, so there is no route-order hazard (Pitfall 9). 409
// CONFLICT bodies flow through the centralized errorHandler contract.
listingsRouter.patch(
  "/:slug/status",
  requireAuth(),
  validate(listingStatusTransitionSchema, "body"),
  async (req, res) => {
    const data = req.validated!.body as ListingStatusTransition;
    const detail = await listingService.transitionListing(
      req.user!.id,
      String(req.params.slug),
      data.target,
    );
    res.json(listingDetailSchema.parse(detail));
  },
);
