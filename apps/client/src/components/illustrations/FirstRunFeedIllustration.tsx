// 19-UI-SPEC §The Illustration System — STATES-05 illustration 3 of 3 (the
// first-run empty feed). Hand-tuned geometric inline SVG in the token
// palette: the empty noticeboard — an rx≈2 board outline (secondary fill,
// border stroke) with four corner pin dots, ONE pinned tag hanging centered
// (rx≈2 card outline, its pin dot above in the primary ink — the
// composition's single accent), and two empty tag outlines (background fill,
// muted stroke) suggesting the board awaiting its first notices. Contract:
// ONE svg root, viewBox "0 0 120 96", aria-hidden + non-focusable decoration
// (the heading/body carry the meaning — WCAG 1.1.1), className carries the
// render height (h-32 w-auto), colors ride className token utilities ONLY
// from the sanctioned nine-token set (zero color literals — the theme flip
// is automatic), every stroked element sets strokeWidth={1.5} explicitly as
// a JSX prop, and the accent budget stays at ≤ 2 primary shapes per
// composition. No motion, no blending tricks, no external references — flat
// geometric fills and strokes only. The consumer mount (the feed
// campus-empty branch) lands in 19-05. Single export
// (react-refresh/only-export-components is warn tree-wide, lint runs
// --max-warnings 0).

export function FirstRunFeedIllustration() {
  return (
    <svg
      viewBox="0 0 120 96"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
      className="h-32 w-auto"
    >
      {/* The noticeboard — the rx≈2 stamp/tag silhouette at board scale. */}
      <rect
        x="18"
        y="14"
        width="84"
        height="68"
        rx="2"
        className="fill-secondary stroke-border"
        strokeWidth={1.5}
      />
      {/* Corner pin dots. */}
      <circle cx="24" cy="20" r="2.5" className="fill-card" />
      <circle cx="96" cy="20" r="2.5" className="fill-card" />
      <circle cx="24" cy="76" r="2.5" className="fill-card" />
      <circle cx="96" cy="76" r="2.5" className="fill-card" />
      {/* Empty tag outlines awaiting their notices. */}
      <rect
        x="27"
        y="24"
        width="16"
        height="12"
        rx="2"
        className="fill-background stroke-muted-foreground"
        strokeWidth={1.5}
      />
      <rect
        x="79"
        y="58"
        width="16"
        height="12"
        rx="2"
        className="fill-background stroke-muted-foreground"
        strokeWidth={1.5}
      />
      {/* The ONE pinned tag hanging centered. */}
      <circle cx="60" cy="35" r="3" className="fill-primary" />
      <rect
        x="46"
        y="38"
        width="28"
        height="26"
        rx="2"
        className="fill-card stroke-border"
        strokeWidth={1.5}
      />
    </svg>
  );
}
