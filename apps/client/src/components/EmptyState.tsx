import type { ReactNode } from "react";

// 10-UI-SPEC §Surface Contracts §6 "L2 composition components (minted)": the
// EmptyState — the centered empty geometry the feed no-results/campus-empty
// states (UI-05, plan 10-04) and the detail gone-state (UI-06, plan 10-05)
// re-house into; the geometry formalizes the inline FeedPage empty divs
// (`flex flex-col items-center gap-3 py-16 text-center` → heading → body →
// one Button). Contract class-for-class: the root div carries
// data-slot="empty-state"; the heading is an H2 (`font-heading text-xl
// font-semibold` — page-scope emptiness never claims the h1), the body a `p`
// (`max-w-sm text-sm text-muted-foreground`), and exactly ONE optional action
// (the default or outline Button the 10-UI-SPEC §Copywriting Contract copy
// table assigns per state — "Clear all filters" / "Post a listing" / "Sign in
// to post" / "Back to feed"). Conditional-render house rule: an absent action
// renders no button shell; the locked copy lives in the CONSUMERS, not here.
// Zero icons, zero illustrations this phase (the one-size 16px icon contract
// holds; state icons/illustrations land with Phase 12's STATES-05 budget).
// Single export (react-refresh/only-export-components is warn tree-wide,
// lint runs --max-warnings 0); data-slot="error-state"'s sibling — ErrorState
// shares this geometry under its own seam for page-scope failures.

interface EmptyStateProps {
  /** The empty-state heading — rendered as an h2 (never the page's h1). */
  heading: string;
  /** The muted body — the consumer's locked copy (string or node). */
  body: ReactNode;
  /** The single recovery action (a default or outline Button per the copy table). */
  action?: ReactNode;
}

export function EmptyState({ heading, body, action }: EmptyStateProps) {
  return (
    <div
      data-slot="empty-state"
      className="flex flex-col items-center gap-3 py-16 text-center"
    >
      <h2 className="font-heading text-xl font-semibold">{heading}</h2>
      <p className="max-w-sm text-sm text-muted-foreground">{body}</p>
      {action != null ? action : null}
    </div>
  );
}
