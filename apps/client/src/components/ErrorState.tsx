import type { ReactNode } from "react";

// 10-UI-SPEC §Surface Contracts §6 "L2 composition components (minted)": the
// ErrorState — EmptyState's geometry under data-slot="error-state", for
// PAGE-SCOPE failures (the feed fetch failure and the detail non-404 fetch
// failure re-house into it — plans 10-04/10-05). SCOPE RULE: Alert remains
// the row/panel failure surface (the favorites-snapshot alert row, the
// page-level mutation-failure alerts) — ErrorState replaces the page only.
// The heading is a plain CAUSE ("Can't reach the marketplace"), never an API
// code; the body is one sentence + what to do ("Check your connection and
// try again."); the action is the ONE "Try again" — effectively required for
// errors, typed optional to keep the same conditional-render family as
// EmptyState (an absent action renders no button shell; the symmetry is the
// point of the shared geometry). Zero icons, zero illustrations this phase
// (state icons/illustrations land with Phase 12's STATES-05 budget). Single
// export (react-refresh/only-export-components is warn tree-wide, lint runs
// --max-warnings 0); data-slot="error-state" is the pinning seam — distinct
// from EmptyState's "empty-state" so the state re-housings pin the right one.

interface ErrorStateProps {
  /** The plain-cause heading — rendered as an h2, never an API code. */
  heading: string;
  /** The muted body — one sentence + what to do (string or node). */
  body: ReactNode;
  /** The ONE recovery action ("Try again" re-firing the query) — effectively required. */
  action?: ReactNode;
}

export function ErrorState({ heading, body, action }: ErrorStateProps) {
  return (
    <div
      data-slot="error-state"
      className="flex flex-col items-center gap-3 py-16 text-center"
    >
      <h2 className="font-heading text-xl font-semibold">{heading}</h2>
      <p className="max-w-sm text-sm text-muted-foreground">{body}</p>
      {action != null ? action : null}
    </div>
  );
}
