import { z } from "zod";

// The centralized error contract (SC3): every API failure the server emits — and every
// error state the client renders — speaks this exact shape. Zod 4 idioms throughout.

/** Closed vocabulary of application error codes carried on every error response. */
export const appErrorCodeSchema = z.enum([
  "VALIDATION_ERROR",
  "MALFORMED_JSON",
  "NOT_FOUND",
  "CONFLICT",
  "DB_P2002",
  "DB_P2025",
  "INTERNAL",
]);

export type ErrorCode = z.infer<typeof appErrorCodeSchema>;

// THE centralized error shape: { error: { code, message, details? } }.
export const errorResponseSchema = z.object({
  error: z.object({
    code: appErrorCodeSchema,
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

export type ErrorResponse = z.infer<typeof errorResponseSchema>;
