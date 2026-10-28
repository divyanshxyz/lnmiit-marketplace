import type { ErrorCode } from "@lnm/shared";

// The typed throw target for every later service and socket handler (Plan 01-02 artifact).
// Framework-agnostic on purpose: services throw it; only the Express error middleware
// (errorHandler.ts) knows how to turn it into an HTTP response.
export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;

  constructor(status: number, code: ErrorCode, message: string) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
  }
}
