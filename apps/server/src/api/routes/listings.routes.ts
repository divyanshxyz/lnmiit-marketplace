import { Router } from "express";
import {
  feedQuerySchema,
  feedResponseSchema,
  type FeedQuery,
} from "@lnm/shared";
import { validate } from "../middleware/validate";
import { optionalAuth } from "../middleware/optionalAuth";
import { browseFeed, searchFeed } from "../../repositories/listing.repo";

// Listings routes (03-01 browse + 03-03 search, DISC-01..05): the anonymous-capable
// feed. GET / rides optionalAuth (anonymous is valid — D-03) + validate(feedQuerySchema,
// "query") whose parsed data the controller reads from req.validated.query (WR-02:
// req.query is never assigned). The controller branches on the TRIMMED q (DISC-03):
// non-blank q takes the ranked-search path (rank ordering replaces the hostel-first
// interleave, A6); blank/absent q stays on browse — searchFeed re-normalizes too, so
// the Pitfall 2 guard holds at both layers. Responses parse through the shared feed
// contract; controllers stay try/catch-free (Express 5 forwards to the centralized
// errorHandler).
// ROUTE ORDER: GET /mine and GET /:slug land here in 03-05 with /mine declared BEFORE
// /:slug (Express matches in declaration order).
export const listingsRouter = Router();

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
