import { useSession } from "../stores/session";

// apiFetch (AUTH-02 client half, Pattern 5): the project's only HTTP entry point.
// Native fetch with credentials "include" over RELATIVE /api/... URLs — the Vite dev
// proxy makes cookies same-origin (native fetch only — the HTTP stack exclusion). On a 401 outside
// the auth surface, ALL parallel callers await ONE POST /api/auth/refresh
// (single-flight, module-level inflight promise — Pitfall 1's client half), then
// replay the original request once. A failed refresh gets ONE race-retry (a sibling
// tab may have just rotated; the shared jar now holds the winner's cookie) before
// the session is declared ended.

export class SessionEndedError extends Error {
  constructor() {
    super("Session ended. Sign in again.");
    this.name = "SessionEndedError";
  }
}

let inflightRefresh: Promise<boolean> | null = null;

function refreshSession(): Promise<boolean> {
  return fetch("/api/auth/refresh", {
    method: "POST",
    credentials: "include",
  }).then((res) => res.ok);
}

/**
 * The socket bridge's auth-recovery seam (05-06): the SAME single-flight refresh
 * (shared inflight promise) the 401 replay path uses — never a second refresh
 * implementation. Outcome is tri-state because a socket connect_error is not
 * always an auth failure: "ok" re-arms the manual reconnect; "ended" means the
 * server answered the refresh twice with failure — the store is flipped
 * anonymous here (the SessionEndedError path, which also drives the socket
 * disconnect); "offline" is a thrown fetch (network down) — the session is NOT
 * declared ended and socket.io's own transport reconnection keeps trying.
 */
export async function refreshSessionRecovery(): Promise<
  "ok" | "ended" | "offline"
> {
  try {
    inflightRefresh ??= refreshSession().finally(() => {
      inflightRefresh = null;
    });
    const ok = await inflightRefresh;
    // One race-retry after a failed refresh — the two-tab race resolves for the
    // replay because the shared jar now holds the winner's cookie.
    const recovered = ok ? true : await refreshSession();
    if (recovered) return "ok";
    useSession.getState().setAnonymous();
    return "ended";
  } catch {
    return "offline";
  }
}

export async function apiFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  // Internal: the post-refresh replay must not re-enter the wrapper (no loops).
  alreadyRetried = false,
): Promise<Response> {
  const res = await fetch(input, { ...init, credentials: "include" });
  const path = String(input);
  if (
    res.status !== 401 ||
    alreadyRetried ||
    path.includes("/api/auth/refresh")
  ) {
    return res;
  }
  // Single flight: every parallel 401 awaits the SAME refresh promise.
  inflightRefresh ??= refreshSession().finally(() => {
    inflightRefresh = null;
  });
  const ok = await inflightRefresh;
  // One automatic retry after a failed refresh — the two-tab race (SESSION_REFRESH_RACE)
  // resolves for the replay because the shared jar now holds the winner's cookie.
  const recovered = ok ? true : await refreshSession();
  if (!recovered) {
    useSession.getState().setAnonymous();
    throw new SessionEndedError();
  }
  return apiFetch(input, init, true);
}
