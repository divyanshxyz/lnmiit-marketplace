// 19-UI-SPEC §The Illustration System — STATES-05 illustration 1 of 3 (the
// 404 compass). Hand-tuned geometric inline SVG in the token palette: a
// circular bezel ring over a card disc, four degree ticks, a two-triangle
// needle (primary north half over a muted south half), a primary center pin,
// and one rx≈2 tag silhouette overlapping the bezel — the noticeboard-stamp
// signature echo. Contract: ONE svg root, viewBox "0 0 120 96", aria-hidden +
// non-focusable decoration (the heading/body carry the meaning — WCAG 1.1.1),
// className carries the render height (h-32 w-auto), colors ride className
// token utilities ONLY from the sanctioned nine-token set (zero color
// literals — the theme flip is automatic), every stroked element sets
// strokeWidth={1.5} explicitly as a JSX prop, and the accent budget stays at
// ≤ 2 primary shapes per composition. No motion, no blending tricks, no
// external references — flat geometric fills and strokes only. Single export
// (react-refresh/only-export-components is warn tree-wide, lint runs
// --max-warnings 0).

export function NotFoundIllustration() {
  return (
    <svg
      viewBox="0 0 120 96"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
      className="h-32 w-auto"
    >
      {/* The bezel: a card disc under a border ring. */}
      <circle cx="60" cy="48" r="34" className="fill-card" />
      <circle
        cx="60"
        cy="48"
        r="34"
        className="stroke-border"
        strokeWidth={1.5}
      />
      {/* Degree ticks at the four cardinal points. */}
      <line
        x1="60"
        y1="17"
        x2="60"
        y2="22"
        className="stroke-muted-foreground"
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      <line
        x1="60"
        y1="74"
        x2="60"
        y2="79"
        className="stroke-muted-foreground"
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      <line
        x1="86"
        y1="48"
        x2="91"
        y2="48"
        className="stroke-muted-foreground"
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      <line
        x1="29"
        y1="48"
        x2="34"
        y2="48"
        className="stroke-muted-foreground"
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      {/* The two-triangle needle: primary north half, muted south half. */}
      <path d="M54 48L66 48L60 24Z" className="fill-primary" />
      <path d="M54 48L66 48L60 72Z" className="fill-muted" />
      {/* The center pin — the second (and last) primary accent. */}
      <circle cx="60" cy="48" r="3.5" className="fill-primary" />
      {/* The tag silhouette overlapping the bezel (the stamp echo). */}
      <rect
        x="76"
        y="16"
        width="28"
        height="17"
        rx="2"
        className="fill-secondary stroke-border"
        strokeWidth={1.5}
      />
      <circle cx="98" cy="24.5" r="2.5" className="fill-background" />
    </svg>
  );
}
