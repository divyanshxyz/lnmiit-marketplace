// 19-UI-SPEC §The Illustration System — STATES-05 illustration 2 of 3 (the
// auth-gate campus tag). Hand-tuned geometric inline SVG in the token
// palette: a lanyard strap line and clip ring above an rx≈2 ID-tag body
// (card fill, border outline) with its pin hole punched through the top, two
// rounded line bars inside (secondary / muted), and one small rx≈2 stamp
// mark in the primary ink — the composition's single accent. Contract: ONE
// svg root, viewBox "0 0 120 96", aria-hidden + non-focusable decoration
// (the byte-locked copy below it carries the meaning — WCAG 1.1.1), the
// className carries the §6 CardHeader mount spacing AND the render height
// (mb-4 h-24 w-auto — the mount site adds nothing), colors ride className
// token utilities ONLY from the sanctioned nine-token set (zero color
// literals — the theme flip is automatic), every stroked element sets
// strokeWidth={1.5} explicitly as a JSX prop, and the accent budget stays at
// ≤ 2 primary shapes per composition. No motion, no blending tricks, no
// external references — flat geometric fills and strokes only. The Google
// door below this decoration stays the first INTERACTIVE element on /auth.
// Single export (react-refresh/only-export-components is warn tree-wide,
// lint runs --max-warnings 0).

export function AuthGateIllustration() {
  return (
    <svg
      viewBox="0 0 120 96"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
      className="mb-4 h-24 w-auto"
    >
      {/* The lanyard: strap line into the clip ring the tag hangs from. */}
      <line
        x1="60"
        y1="6"
        x2="60"
        y2="13"
        className="stroke-muted-foreground"
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      <circle
        cx="60"
        cy="18"
        r="5"
        className="stroke-muted-foreground"
        strokeWidth={1.5}
      />
      {/* The ID-tag body — the rx≈2 stamp/tag silhouette. */}
      <rect
        x="34"
        y="26"
        width="52"
        height="60"
        rx="2"
        className="fill-card stroke-border"
        strokeWidth={1.5}
      />
      {/* The pin hole punched through the tag top. */}
      <circle
        cx="60"
        cy="36"
        r="4"
        className="fill-background stroke-muted-foreground"
        strokeWidth={1.5}
      />
      {/* Two rounded line bars — the unread tag awaiting its owner's name. */}
      <rect
        x="44"
        y="52"
        width="32"
        height="6"
        rx="2"
        className="fill-secondary"
      />
      <rect x="44" y="63" width="22" height="6" rx="2" className="fill-muted" />
      {/* The stamp mark — the single primary accent. */}
      <rect
        x="66"
        y="73"
        width="14"
        height="8"
        rx="2"
        className="fill-primary"
      />
    </svg>
  );
}
