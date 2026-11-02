import { Navigate, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { Skeleton } from "@/skeleton";
import { useSession } from "../stores/session";

// Splash (UI-SPEC E1): the full-screen bg-background + centered Skeleton shown while
// the initial session check is in flight — never the logged-out UI, never a flash.
// Shared by the boot shell (App) and the route guard; defined here because both
// import this module.
export function Splash() {
  return (
    <div className="bg-background flex min-h-screen items-center justify-center">
      <Skeleton className="h-4 w-48" />
    </div>
  );
}

/**
 * S9 from-carry validation (T-05-10 open-redirect gate, 05-04): a `from`
 * router-state value is honored ONLY when it is a same-origin absolute PATH —
 * a string starting with "/" that is not protocol-relative ("//host"). Absolute
 * URLs ("https://evil.com"), protocol-relative forms, and anything that is not
 * a string fail closed: the caller keeps today's hardcoded target, so no
 * crafted deep link can bounce a sign-in off-origin. Exported for the auth
 * screens' success handlers and unit-asserted in auth.screens.test.tsx.
 */
export function isSafeReturnPath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//")
  );
}

// Route guard (UX only — every data route is server-guarded by requireAuth
// regardless): needs-profile -> /auth/profile, anonymous -> /auth, loading -> splash.
// S9 (05-04, D-15 payoff): the anonymous branch carries the requested path in
// router state so the auth screens can return to the deep link after sign-in;
// the needs-profile and loading branches are unchanged (no existing surface
// sets from, so every current flow is byte-identical).
export function RequireAuth({ children }: { children: ReactNode }) {
  const status = useSession((s) => s.status);
  const location = useLocation();
  if (status === "loading") return <Splash />;
  if (status === "needs-profile") {
    return <Navigate to="/auth/profile" replace />;
  }
  if (status === "anonymous") {
    return <Navigate to="/auth" replace state={{ from: location.pathname }} />;
  }
  return <>{children}</>;
}
