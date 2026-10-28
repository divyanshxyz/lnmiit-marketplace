import { errorResponseSchema } from "@lnm/shared";

// Client-side half of SC3: failed responses are parsed with the SAME shared Zod error
// contract the server produces from, so both apps speak one error shape.
export function parseApiError(
  status: number,
  bodyText: string,
): { code: string; message: string } | null {
  if (status >= 200 && status < 300) return null;
  try {
    const parsed = errorResponseSchema.safeParse(JSON.parse(bodyText));
    if (parsed.success) {
      return {
        code: parsed.data.error.code,
        message: parsed.data.error.message,
      };
    }
  } catch {
    // Not JSON, or not the shared shape (e.g. an HTML error page) — fall through.
  }
  return { code: "UNKNOWN", message: `Request failed (status ${status})` };
}
