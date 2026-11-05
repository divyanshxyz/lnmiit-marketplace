import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import type { SessionStatus } from "../stores/session";
import { useSession } from "../stores/session";

// Screen-test harness for the Phase 3 listings surfaces (03-02 Task 1): every
// renderListings call wraps the tree in a FRESH QueryClient (retry disabled —
// tests assert rendered states, not retry behavior) inside a MemoryRouter rooted
// at `route`, and forces the session store to the requested status so feed/shell
// variants render deterministically. This is the harness every listings test uses.

/** Fixture session user — a complete profile carrying a hostel (DISC-05). */
export const SESSION_USER = {
  id: "u1",
  email: "student@lnmiit.ac.in",
  displayName: "Test Student",
  hostel: "BH1" as const,
  batch: 2023,
  // D-02 (06-03) session-role widening: non-admin fixture — the STUDENT default's
  // explicit form (no listings surface is role-gated).
  role: "STUDENT" as const,
};

export type ListingsSession = Extract<
  SessionStatus,
  "loading" | "anonymous" | "authenticated"
>;

export function renderListings(
  ui: ReactElement,
  {
    route = "/",
    session = "anonymous",
  }: { route?: string; session?: ListingsSession } = {},
) {
  if (session === "authenticated") {
    useSession.setState({ status: "authenticated", user: SESSION_USER });
  } else {
    useSession.setState({ status: session, user: null });
  }
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
      </QueryClientProvider>,
    ),
  };
}
