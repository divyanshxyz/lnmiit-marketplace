import { healthResponseSchema, type HealthResponse } from "@lnm/shared";
import { useEffect, useState } from "react";
import { parseApiError } from "./lib/apiError";

// Distinguishes a non-OK API response (render the shared error contract's code/message)
// from a network failure (generic unreachable line) inside this single component.
class ApiRequestError extends Error {
  readonly api: { code: string; message: string };
  constructor(api: { code: string; message: string }) {
    super(api.message);
    this.name = "ApiRequestError";
    this.api = api;
  }
}

// Walking-skeleton view: fetches /api/health through the Vite dev proxy and renders the
// result parsed by the SHARED Zod contract (SC3 client half). Error states render the
// same shared contract via parseApiError — one component for loading/success/failure.
export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ code: string; message: string } | null>(
    null,
  );

  useEffect(() => {
    let cancelled = false;
    fetch("/api/health")
      .then(async (res) => {
        if (!res.ok) {
          // Non-OK: read the body through the shared error contract's client half (SC3).
          throw new ApiRequestError(
            parseApiError(res.status, await res.text()) ?? {
              code: "UNKNOWN",
              message: `Request failed (status ${res.status})`,
            },
          );
        }
        return healthResponseSchema.parse(await res.json());
      })
      .then((data) => {
        if (!cancelled) setHealth(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof ApiRequestError
              ? err.api
              : { code: "UNREACHABLE", message: "Could not reach the server" },
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 p-6 text-slate-100">
      <div className="w-full max-w-sm rounded-xl border border-slate-800 bg-slate-900 p-6 shadow-lg">
        <h1 className="mb-4 text-xl font-semibold">LNMIIT Marketplace</h1>
        {loading && <p className="text-sm text-slate-400">loading…</p>}
        {error && (
          <p className="text-sm text-red-400">
            error: {error.code} — {error.message}
          </p>
        )}
        {health && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-slate-400">service</dt>
            <dd>{health.service}</dd>
            <dt className="text-slate-400">nodeEnv</dt>
            <dd>{health.nodeEnv}</dd>
            <dt className="text-slate-400">port</dt>
            <dd>{health.port}</dd>
            <dt className="text-slate-400">db</dt>
            <dd
              className={
                health.dbConnected ? "text-emerald-400" : "text-red-400"
              }
            >
              {health.dbConnected ? "connected" : "unreachable"}
            </dd>
          </dl>
        )}
      </div>
    </main>
  );
}
