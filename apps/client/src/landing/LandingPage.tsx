import { Link } from "react-router-dom";
import { cn } from "cn";
import { buttonVariants } from "@/button";
import { useDocumentTitle } from "../lib/useDocumentTitle";
import { useSession } from "../stores/session";

// The public landing (LAND-05/LAND-07, 21-01 — the UI-SPEC's Commit-Discipline
// commit 1): a standalone page OUTSIDE AppShell and RequireAuth, lazy-mounted
// from App.tsx as the tree's first lazy route. This commit carries the page
// shell + the hero COPY TRACK with its §Typography display classes; the
// visual frame, motion, and the remaining four sections land with plan 03
// (the hallmark run).
//
// Security V5 (T-21-01): the landing renders ZERO URL-derived or
// user-derived text — every visible string is a module-top fixed constant
// (the SafetyPage idiom), and no location read exists anywhere in the
// module. Standing rule 2: zero wiring tokens — the page's ONLY dynamic
// input is the one session-store read below (no queries, no mutations, no
// RHF, no sockets). The page never renders in status "loading": App.tsx's
// boot gate returns the splash until the initial /me resolves, so there is
// no branch flicker and no branch skeleton (UI Considerations).

// Copywriting Contract rows (binding) — fixed contract copy, no
// interpolation; real ASCII characters in constants. The headline is the
// working candidate (finalized at the hallmark run in plan 04, re-pinned
// there); the landing title equals the static <title> tag (the equality pin
// lands with the sections plan's suite).
const LANDING_TITLE = "LNMIIT Marketplace — the campus marketplace, verified";
const LANDING_HEADLINE = "The campus marketplace, verified.";
const LANDING_LEAD =
  "The peer-to-peer classifieds board for verified LNMIIT institute addresses.";
const OPEN_CTA_LABEL = "Open the marketplace";
const JOIN_CTA_LABEL = "Join the marketplace";
const BROWSE_CTA_LABEL = "Browse listings";

export function LandingPage() {
  const status = useSession((s) => s.status);
  useDocumentTitle(LANDING_TITLE);
  // Session branch (UI-SPEC Route Arrangement): needs-profile users can
  // browse, so the signed-in variant covers authenticated AND needs-profile;
  // anything else (anonymous — "loading" is owned by the boot splash) gets
  // the signed-out pair. CTAs are Links carrying the Button variants' exact
  // classes — real hrefs for the suite's role+href pins, size="lg" per the
  // hero contract.
  const signedIn = status === "authenticated" || status === "needs-profile";
  return (
    <main className="mx-auto w-full max-w-6xl px-4 sm:px-6">
      {/* S1 hero COPY TRACK (the Stage posture's 5-track copy block; the
          visual 7-track frame lands with plan 03). §Typography Display row
          classes verbatim. */}
      <section className="pt-10 pb-16 lg:pt-16 lg:pb-20">
        <h1 className="min-w-0 font-heading text-[2.5rem] leading-[1.1] font-semibold tracking-tight text-balance break-words lg:text-[3.5rem]">
          {LANDING_HEADLINE}
        </h1>
        <p className="mt-4 text-lg text-muted-foreground">{LANDING_LEAD}</p>
        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          {signedIn ? (
            <Link to="/browse" className={cn(buttonVariants({ size: "lg" }))}>
              {OPEN_CTA_LABEL}
            </Link>
          ) : (
            <>
              <Link to="/auth" className={cn(buttonVariants({ size: "lg" }))}>
                {JOIN_CTA_LABEL}
              </Link>
              <Link
                to="/browse"
                className={cn(
                  buttonVariants({ size: "lg", variant: "outline" }),
                )}
              >
                {BROWSE_CTA_LABEL}
              </Link>
            </>
          )}
        </div>
      </section>
    </main>
  );
}

// React.lazy consumes the default export (App.tsx's lazy route); the named
// export above is the module's public contract (the suites + plan 03's nav
// consume it by name).
export default LandingPage;
