import { errorResponseSchema, type ErrorResponse } from "@lnm/shared";
import type { NextFunction, Request, Response } from "express";
import { vi, describe, expect, it } from "vitest";
import { z } from "zod";
import { Prisma } from "../../generated/prisma/client";
import { AppError } from "./appError";
import { errorHandler } from "./errorHandler";

// Unit harness (Plan Task 3): drive the middleware directly with a stubbed res —
// chainable status spy, json spy, configurable headersSent — no HTTP needed.
function stubRes(headersSent = false) {
  const res = {
    headersSent,
    status: vi.fn(),
    json: vi.fn(),
  } as unknown as Response & {
    headersSent: boolean;
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
  };
  res.status.mockReturnValue(res);
  return { res, json: res.json, next: vi.fn() as unknown as NextFunction };
}

const req = {} as Request;

const zodError = (() => {
  const result = z.object({ message: z.string() }).safeParse({ message: 42 });
  if (result.success) throw new Error("fixture must fail");
  return result.error;
})();

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError("prisma fixture", {
    code,
    clientVersion: "7.10.1",
  });

describe("errorHandler", () => {
  it("maps a ZodError to 422 VALIDATION_ERROR with details", () => {
    const { res, json } = stubRes();
    errorHandler(zodError, req, res, vi.fn());
    expect(res.status).toHaveBeenCalledWith(422);
    const payload = json.mock.calls[0][0] as ErrorResponse;
    expect(payload.error.code).toBe("VALIDATION_ERROR");
    expect(payload.error.details).toBeDefined();
    expect(() => errorResponseSchema.parse(payload)).not.toThrow();
  });

  it("maps AppError to its own status and code", () => {
    const { res, json } = stubRes();
    errorHandler(new AppError(404, "NOT_FOUND", "nope"), req, res, vi.fn());
    expect(res.status).toHaveBeenCalledWith(404);
    const payload = json.mock.calls[0][0] as ErrorResponse;
    expect(payload.error.code).toBe("NOT_FOUND");
    expect(payload.error.message).toBe("nope");
    expect(() => errorResponseSchema.parse(payload)).not.toThrow();
  });

  it("maps Prisma P2002 to 409 DB_P2002", () => {
    const { res, json } = stubRes();
    errorHandler(prismaError("P2002"), req, res, vi.fn());
    expect(res.status).toHaveBeenCalledWith(409);
    const payload = json.mock.calls[0][0] as ErrorResponse;
    expect(payload.error.code).toBe("DB_P2002");
    expect(() => errorResponseSchema.parse(payload)).not.toThrow();
  });

  it("maps Prisma P2025 to 404 DB_P2025", () => {
    const { res, json } = stubRes();
    errorHandler(prismaError("P2025"), req, res, vi.fn());
    expect(res.status).toHaveBeenCalledWith(404);
    const payload = json.mock.calls[0][0] as ErrorResponse;
    expect(payload.error.code).toBe("DB_P2025");
    expect(() => errorResponseSchema.parse(payload)).not.toThrow();
  });

  it("maps unmapped Prisma known codes (like ETIMEDOUT) to 500 INTERNAL", () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { res, json } = stubRes();
      errorHandler(prismaError("ETIMEDOUT"), req, res, vi.fn());
      expect(res.status).toHaveBeenCalledWith(500);
      const payload = json.mock.calls[0][0] as ErrorResponse;
      expect(payload.error.code).toBe("INTERNAL");
      expect(() => errorResponseSchema.parse(payload)).not.toThrow();
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it("maps a body-parser SyntaxError to 400 MALFORMED_JSON (Pitfall 10)", () => {
    const { res, json } = stubRes();
    const err = new SyntaxError("Unexpected token n in JSON at position 0");
    (err as SyntaxError & { body: string }).body = "not-json";
    errorHandler(err, req, res, vi.fn());
    expect(res.status).toHaveBeenCalledWith(400);
    const payload = json.mock.calls[0][0] as ErrorResponse;
    expect(payload.error.code).toBe("MALFORMED_JSON");
    expect(() => errorResponseSchema.parse(payload)).not.toThrow();
  });

  it("hides internal error detail from the 500 response (T-01-04)", () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { res, json } = stubRes();
      errorHandler(new Error("internal-detail-marker"), req, res, vi.fn());
      expect(res.status).toHaveBeenCalledWith(500);
      const payload = json.mock.calls[0][0] as ErrorResponse;
      expect(payload.error.code).toBe("INTERNAL");
      expect(payload.error.message).toBe("Internal server error");
      // The real message/stack stay server-side (console.error only) — never in the body.
      expect(JSON.stringify(payload)).not.toContain("internal-detail-marker");
      expect(() => errorResponseSchema.parse(payload)).not.toThrow();
      expect(consoleSpy).toHaveBeenCalled();
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it("delegates to the default handler when headers were already sent", () => {
    const { res, json, next } = stubRes(true);
    const err = new Error("late failure");
    errorHandler(err, req, res, next);
    expect(json).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(err);
  });
});
