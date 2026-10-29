import { healthResponseSchema, type HealthResponse } from "@lnm/shared";
import { useEffect, useState } from "react";
import { Route, Routes } from "react-router-dom";
import { CompleteProfileScreen } from "./auth/CompleteProfileScreen";
import { RequestOtpScreen } from "./auth/RequestOtpScreen";
import { RequireAuth, Splash } from "./auth/RequireAuth";
import { VerifyOtpScreen } from "./auth/VerifyOtpScreen";
import { apiFetch } from "./lib/apiFetch";
import { parseApiError } from "./lib/apiError";
import { useSession } from "./stores/session";

// Boot (AUTH-02): one GET /api/auth/me while the splash is up. A 401 here rides the
// wrapper's silent refresh + one replay (the /me path is NOT excluded); only a
// second 401 means there is genuinely no session -> anonymous. SessionEndedError is
// already backed by the wrapper's setAnonymous.
function useSessionBootstrap() {
  useEffect(() => {
    let cancelled = false;
    apiFetch("/api/auth/me")
      .then(async (res) => {
        if (!res.ok) {
          if (!cancelled) useSession.getState().setAnonymous();
          return;
        }
        const payload = await res.json();
        if (!cancelled) useSession.getState().setSession(payload);
      })
      .catch(() => {
        // SessionEndedError (refresh failed twice): the wrapper already flipped the
        // store to anonymous; anything else is a network failure — anonymous is the
        // safe landing because the splash must never hang forever.
        if (!cancelled) useSession.getState().setAnonymous();
      });
    return () => {
      cancelled = true;
    };
  }, []);
}

// Minimal signed-in landing this phase (Phase 3 builds the real marketplace shell).
function Landing() {
  const user = useSession((s) => s.user);
  return (
    <main className="bg-background text-foreground flex min-h-screen items-center justify-center">
      <p className="text-muted-foreground text-sm">
        Signed in{user?.displayName ? ` as ${user.displayName}` : ""} — the
        marketplace arrives in Phase 3.
      </p>
    </main>
  );
}

// The Phase 1 walking-skeleton health card, preserved verbatim at /health.
function HealthCard() {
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
          throw new Error(
            parseApiError(res.status, await res.text())?.message ??
              `Request failed (status ${res.status})`,
          );
        }
        return healthResponseSchema.parse(await res.json());
      })
      .then((data) => {
        if (!cancelled) setHealth(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError({
            code: "UNREACHABLE",
            message:
              err instanceof Error ? err.message : "Could not reach the server",
          });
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

// Routed shell: splash while the boot /me resolves (UI-SPEC E1), auth routes public,
// everything else behind the (UX-only) RequireAuth guard — the server re-checks all.
export function App() {
  useSessionBootstrap();
  const status = useSession((s) => s.status);

  // Boot gate: the splash covers EVERYTHING until the initial /me resolves —
  // never the logged-out UI, never a flash (UI-SPEC E1).
  if (status === "loading") return <Splash />;

  return (
    <Routes>
      <Route path="/auth" element={<RequestOtpScreen />} />
      <Route path="/auth/verify" element={<VerifyOtpScreen />} />
      <Route path="/auth/profile" element={<CompleteProfileScreen />} />
      <Route path="/health" element={<HealthCard />} />
      <Route
        path="/"
        element={
          <RequireAuth>
            <Landing />
          </RequireAuth>
        }
      />
      <Route
        path="*"
        element={
          <RequireAuth>
            <Landing />
          </RequireAuth>
        }
      />
    </Routes>
  );
}
