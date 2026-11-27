import { useEffect } from "react";

// LAND-07 (21-01): the ONE page-side document-title writer. Pages call the
// hook; AppShell (App.tsx) owns the neutral "LNMIIT Marketplace" default in
// a useLayoutEffect keyed on location.pathname. The SHELL half runs
// PRE-PAINT (layout effects fire before the browser repaints, hence before
// every passive effect): on cold boot at a titled page the shell reset has
// already run by the time this passive effect assigns the page title, so the
// neutral default can never clobber it — React runs CHILD passive effects
// BEFORE parent passive effects on mount (bottom-up commit order), so a
// naive all-passive version lets the shell default win on every cold shell
// mount (21-RESEARCH Pattern 3, the UI-SPEC parenthetical inverted). Keying
// the shell reset on pathname is also what kills the stale-title class:
// navigating to any title-less shell page (detail, chats, admin, profile)
// re-resets to neutral. The landing sits OUTSIDE the shell — no reset ever
// competes with it.
//
// Contract: assigns document.title on mount and whenever the title changes.
// Passive phase only — pages never race the pre-paint shell reset. Single
// export per file (react-refresh/only-export-components is warn tree-wide;
// lint runs --max-warnings 0).

/** The ONE page-side title writer. Passive effect keyed on the title. */
export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = title;
  }, [title]);
}
