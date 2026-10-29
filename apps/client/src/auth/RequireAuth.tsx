import { Navigate } from "react-router-dom";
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

// Route guard (UX only — every data route is server-guarded by requireAuth
// regardless): needs-profile -> /auth/profile, anonymous -> /auth, loading -> splash.
export function RequireAuth({ children }: { children: ReactNode }) {
  const status = useSession((s) => s.status);
  if (status === "loading") return <Splash />;
  if (status === "needs-profile") {
    return <Navigate to="/auth/profile" replace />;
  }
  if (status === "anonymous") return <Navigate to="/auth" replace />;
  return <>{children}</>;
}
