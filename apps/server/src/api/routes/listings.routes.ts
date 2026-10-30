import { Router } from "express";
import {
  feedQuerySchema,
  feedResponseSchema,
  type FeedQuery,
} from "@lnm/shared";
import { validate } from "../middleware/validate";
import { optionalAuth } from "../middleware/optionalAuth";
import { browseFeed } from "../../repositories/listing.repo";

// Listings routes (03-01, DISC-01/02/04/05): the anonymous-capable browse feed.
// GET / rides optionalAuth (anonymous is valid — D-03) + validate(feedQuerySchema,
// "query") whose parsed data the controller reads from req.validated.query (WR-02:
// req.query is never assigned). Responses parse through the shared feed contract;
// controllers stay try/catch-free (Express 5 forwards to the centralized errorHandler).
// ROUTE ORDER: GET /mine and GET /:slug land here in 03-05 with /mine declared BEFORE
// /:slug (Express matches in declaration order).
export const listingsRouter = Router();

listingsRouter.get(
  "/",
  optionalAuth(),
  validate(feedQuerySchema, "query"),
  async (req, res) => {
    const query = req.validated!.query as FeedQuery;
    const feed = await browseFeed({
      ...query,
      viewerHostel: req.user?.hostel ?? null,
    });
    res.json(feedResponseSchema.parse(feed));
  },
);
