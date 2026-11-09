import { errorResponseSchema, type ErrorCode } from "@lnm/shared";
import type { ErrorRequestHandler, Response } from "express";
import { z, ZodError } from "zod";
import { env } from "../../config/env";
import { Prisma } from "../../generated/prisma/client";
import { AppError } from "./appError";

// Write EVERY error body through the shared contract — never ad-hoc JSON (SC3).
function sendError(
  res: Response,
  status: number,
  code: ErrorCode,
  message: string,
  details?: unknown,
) {
  res.status(status).json(
    errorResponseSchema.parse({
      error: { code, message, ...(details === undefined ? {} : { details }) },
    }),
  );
}

// Prisma known-error codes → HTTP status. P2025 (record not found) → 404,
// P2002 (unique constraint) → 409, anything else known → 500.
const PRISMA_STATUS: Record<string, number> = {
  P2025: 404,
  P2002: 409,
};

// Centralized error middleware — THE classification point for every failure (SC3).
// Registration order is the contract: this must be the LAST middleware in createApp().
// Controllers stay try/catch-free; Express 5 forwards async rejections here.
export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  // Headers already sent → delegate to Express's default handler, which closes the
  // connection (expressjs.com error-handling guide). Responding again is impossible.
  if (res.headersSent) {
    next(err);
    return;
  }

  if (err instanceof ZodError) {
    // Invalid input: 422 with Zod's own field-level details (T-01-04 allows these —
    // they describe the request, never internals).
    sendError(
      res,
      422,
      "VALIDATION_ERROR",
      "Invalid input",
      z.treeifyError(err),
    );
    return;
  }

  if (err instanceof AppError) {
    sendError(res, err.status, err.code, err.message);
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    const status = PRISMA_STATUS[err.code] ?? 500;
    // Raw ORM error detail stays server-side: the body carries the mapped code only.
    console.error("Prisma known error:", err.code, err.message);
    const code: ErrorCode =
      err.code === "P2002" || err.code === "P2025"
        ? `DB_${err.code}`
        : "INTERNAL";
    sendError(res, status, code, "Database error");
    return;
  }

  if (err instanceof SyntaxError && "body" in err) {
    // Express 5 body-parser parse failure (entity.parse.failed) → the 400 JSON shape,
    // never an HTML default page (Pitfall 10, T-01-05).
    sendError(res, 400, "MALFORMED_JSON", "Request body is not valid JSON");
    return;
  }

  // Unknown failure: log the real error server-side ONLY; the response carries a fixed
  // message. Stack details are included exclusively when NODE_ENV is exactly
  // "development" — never in production (T-01-04, ASVS V7).
  console.error("Unhandled error:", err);
  sendError(
    res,
    500,
    "INTERNAL",
    "Internal server error",
    env.NODE_ENV === "development"
      ? { stack: err instanceof Error ? err.stack : String(err) }
      : undefined,
  );
};
