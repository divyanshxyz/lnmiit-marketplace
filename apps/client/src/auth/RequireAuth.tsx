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
    <div className="flex min-h-screen items-center justify-center bg-background">
      <Skeleton className="h-4 w-48" />
    </div>
  );
}

// isSafeReturnPath (the S9 from-validation, T-05-10) lives in @lnm/shared —
// the ONE hardened validator tree-wide (17-02 AUTH-13 consolidation retired
// the client-local copy). This file exports components only (react-refresh),
// and the auth screens import the validator from the barrel.

// Route guard (UX only — every data route is server-guarded by requireAuth
// regardless): needs-profile -> /auth/profile, anonymous -> /auth, loading -> splash.
// S9 (05-04, D-15 payoff): the anonymous branch carries the requested path in
// router state so the auth screens can return to the deep link after sign-in
// (validated same-origin only by the shared isSafeReturnPath helper); the needs-profile
// and loading branches are unchanged (no existing surface sets from, so every
// current flow is byte-identical).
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
