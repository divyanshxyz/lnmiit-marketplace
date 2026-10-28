import type { RequestHandler } from "express";
import type { ZodType } from "zod";

// Zod-at-the-edge (SC3): every route validates its input through this factory before
// touching req data. On failure the ZodError is forwarded to the centralized
// errorHandler — controllers stay try/catch-free (Express 5 auto-forwards).
export const validate =
  (schema: ZodType, source: "body" | "query" = "body"): RequestHandler =>
  (req, _res, next) => {
    // Express 5: req.body is undefined (not {}) when unparsed — tolerate it (Pitfall 10).
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      next(result.error);
      return;
    }
    // Assign the parsed (coerced/stripped) data back onto the request, then continue
    // the chain — a middleware that neither responds nor calls next() hangs the request.
    Object.assign(req, { [source]: result.data });
    next();
  };
