import type { ReactNode } from "react";

// 10-UI-SPEC §Surface Contracts §6 "L2 composition components (minted)": the
// EmptyState — the centered empty geometry the feed no-results/campus-empty
// states (UI-05, plan 10-04) and the detail gone-state (UI-06, plan 10-05)
// re-house into; the geometry formalizes the inline FeedPage empty divs
// (`flex flex-col items-center gap-3 py-16 text-center` → heading → body →
// one Button). Contract class-for-class: the root div carries
// data-slot="empty-state"; the heading is an H2 (`max-w-full font-heading text-xl
// font-semibold break-words` — page-scope emptiness never claims the h1; the
// WR-02 wrap guard, 19 fix leg + G-19-3 max-w-full constraint: echo consumers
// interpolate untrusted URL-carried text — the feed no-results q has NO parser
// or length bound — so max-w-full caps h2 inside flex-col items-center and
// break-words wraps long unbroken values instead of forcing horizontal
// overflow), the body a `p`
// (`max-w-sm text-sm text-muted-foreground`), and exactly ONE optional action
// (the default or outline Button the 10-UI-SPEC §Copywriting Contract copy
// table assigns per state — "Clear all filters" / "Post a listing" / "Sign in
// to post" / "Back to feed"). Conditional-render house rule: an absent action
// renders no button shell; the locked copy lives in the CONSUMERS, not here.
// The STATES-05 illustration budget landed (19-04): exactly three sanctioned
// illustrations (the 404 compass, the auth-gate campus tag, the first-run-feed
// pinned board) ride the ONE optional illustration slot below, rendered as
// the first child under the frozen gap-3 rhythm. The component itself stays
// icon-free (the one-size 16px icon contract holds everywhere else).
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
  /** The optional STATES-05 illustration (one of the three sanctioned inline
   * SVGs) — rendered as the FIRST child when present; an absent prop renders
   * no shell (the same conditional-render house rule as the action). */
  illustration?: ReactNode;
}

export function EmptyState({
  heading,
  body,
  action,
  illustration,
}: EmptyStateProps) {
  return (
    <div
      data-slot="empty-state"
      className="flex flex-col items-center gap-3 py-16 text-center"
    >
      {illustration != null ? illustration : null}
      <h2 className="max-w-full font-heading text-xl font-semibold break-words">
        {heading}
      </h2>
      <p className="max-w-sm text-sm text-muted-foreground">{body}</p>
      {action != null ? action : null}
    </div>
  );
}
