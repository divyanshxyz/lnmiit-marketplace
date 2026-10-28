import { describe, expect, it } from "vitest";
import { parseApiError } from "./apiError";

describe("parseApiError", () => {
  it("returns the shared-shape code and message for a 422 error body", () => {
    const body = JSON.stringify({
      error: { code: "VALIDATION_ERROR", message: "Invalid input" },
    });
    expect(parseApiError(422, body)).toEqual({
      code: "VALIDATION_ERROR",
      message: "Invalid input",
    });
  });

  it("falls back to UNKNOWN when the body is not the shared shape (HTML error page)", () => {
    expect(parseApiError(500, "<html>Internal Server Error</html>")).toEqual({
      code: "UNKNOWN",
      message: "Request failed (status 500)",
    });
  });

  it("returns null for 2xx statuses", () => {
    expect(parseApiError(200, JSON.stringify({ ok: true }))).toBeNull();
  });
});
