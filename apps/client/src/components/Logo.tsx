import { cn } from "cn";
import { Link } from "react-router-dom";

// Logo mark and brand navigation anchor for LNMIIT Marketplace.
// Renders the bespoke collegiate marketplace emblem (campus canopy +
// interlocking L & M exchange geometry) paired with the Fraunces display
// wordmark, wrapped in a client-side Link. Since the 21-01 route swap
// (LAND-07) the default destination is the member feed /browse — members'
// brand tap lands on their home — and the landing's self-linking wordmark
// (plan 03) will pass the root path via the optional `to` prop.
// Pinned DOM & accessibility:
// - data-slot="brand-logo" on root Link
// - min-w-0 truncate preserved on the root anchor to fulfill the S1 collapse
//   contract under tight mobile viewports (App.test.tsx brand absorber)
// - focus-visible ring for keyboard navigability (WCAG 2.4.7)
// - hover:opacity-90 and active:scale-[0.99] subtle micro-interactions

interface LogoProps {
  /** Optional extra className applied to the root Link element */
  className?: string;
  /** Whether to show the text label beside the mark (defaults to true) */
  showLabel?: boolean;
  /**
   * Optional destination for the brand Link. Defaults to the member feed
   * /browse post-swap (LAND-07); the landing's wordmark passes "/" to
   * self-link (plan 03).
   */
  to?: string;
}

export function Logo({
  className,
  showLabel = true,
  to = "/browse",
}: LogoProps) {
  return (
    <Link
      to={to}
      data-slot="brand-logo"
      aria-label="LNMIIT Marketplace home"
      className={cn(
        "group flex min-w-0 items-center gap-2.5 truncate rounded-lg text-foreground no-underline transition-opacity outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        className,
      )}
    >
      <div
        data-slot="logo-mark"
        className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground ring-1 ring-primary/25 transition-transform duration-(--motion-fast) group-hover:scale-105 group-active:scale-95"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="size-5"
          aria-hidden="true"
        >
          {/* Campus canopy / stall roofline */}
          <path
            d="M3 8.5L12 3.5L21 8.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Interlocking L & M campus marketplace geometry */}
          <path
            d="M6 10.5V20H11"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M11 20V11.5L14.5 15.5L18 11.5V20"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      {showLabel && (
        <span className="truncate font-heading font-semibold tracking-tight">
          LNMIIT Marketplace
        </span>
      )}
    </Link>
  );
}
