import type { RequestHandler } from "express";
import type { ZodType } from "zod";

// Zod-at-the-edge (SC3): every route validates its input through this factory before
// touching req data. On failure the ZodError is forwarded to the centralized
// errorHandler — controllers stay try/catch-free (Express 5 auto-forwards).
//
// TWO-PATH CONTRACT (WR-02 fix, 03-01): after a successful parse the data ALWAYS lands
// on req.validated[source], and query-reading controllers consume req.validated.query —
// Express 5's req.query is a GETTER-ONLY property and assigning it throws TypeError on
// first use (open review finding 01-REVIEW WR-02; the feed route was the first
// GET-with-query-params endpoint). The parsed-data assign-back onto req is kept
// BODY-ONLY (req.body is assignable) so every existing body route behaves unchanged.

declare module "express-serve-static-core" {
  interface Request {
    /** Parsed output of the validate() middleware, keyed by source. */
    validated?: { body?: unknown; query?: unknown };
  }
}

export const validate =
  (schema: ZodType, source: "body" | "query" = "body"): RequestHandler =>
  (req, _res, next) => {
    // Express 5: req.body is undefined (not {}) when unparsed — tolerate it (Pitfall 10).
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      next(result.error);
      return;
    }
    // Stash the parsed (coerced/stripped) data on req.validated for EVERY source, then
    // continue the chain — a middleware that neither responds nor calls next() hangs.
    req.validated = { ...req.validated, [source]: result.data };
    // Assign-back is body-only: Express 5 permits assigning req.body, but req.query is
    // getter-only and MUST never be assigned (the WR-02 TypeError).
    if (source === "body") {
      req.body = result.data;
    }
    next();
  };
