import { useState } from "react";
import { Link } from "react-router-dom";
import { cn } from "cn";
import { buttonVariants } from "@/button";
import { Logo } from "@/components/Logo";
import { useDocumentTitle } from "../lib/useDocumentTitle";
import { useSession } from "../stores/session";
import { HERO_IMAGE } from "./heroImage";

// The public landing (LAND-01..04, 21-03 — the UI-SPEC's Commit-Discipline
// commit 3, landing sections): a standalone page OUTSIDE AppShell and
// RequireAuth, lazy-mounted from App.tsx as the tree's first lazy route.
// This commit carries the S0 nav (chrome, not a section) + the S1 Stage hero
// (the 5fr/7fr two-track: copy block + the reserved visual frame with the
// MOTION-07 fade over the capture-pending HERO_IMAGE seam); the S2-S5
// sections land with this plan's second task.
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
// there); the landing title equals the static <title> tag (pinned by the
// suite's source-scan equality test).
const LANDING_TITLE = "LNMIIT Marketplace — the campus marketplace, verified";
const LANDING_HEADLINE = "The campus marketplace, verified.";
const LANDING_LEAD =
  "The peer-to-peer classifieds board for verified LNMIIT institute addresses.";
const OPEN_CTA_LABEL = "Open the marketplace";
const JOIN_CTA_LABEL = "Join the marketplace";
const BROWSE_CTA_LABEL = "Browse listings";
const HERO_IMAGE_ALT =
  "The LNMIIT Marketplace feed — real listings from the campus board.";

// The ONE landing container (UI-SPEC Floor 14): the feed's exact container
// idiom; every section's outer element owns background + vertical padding
// and carries this container inside.
const LANDING_CONTAINER_CLASSES = "mx-auto w-full max-w-6xl px-4 sm:px-6";

// The quiet-link hover recipe (ListingDetailPage breadcrumb idiom) for the
// nav's signed-out browse link; the hidden-below-sm pair rides separately so
// the hero secondary CTA carries the target on mobile (UI-SPEC S0).
const QUIET_LINK_CLASSES =
  "inline-flex w-fit items-center gap-1.5 rounded-sm py-1 text-sm font-medium text-muted-foreground transition-colors duration-(--motion-fast) ease-(--ease-standard) hover:text-foreground";
const NAV_QUIET_LINK_CLASSES = "hidden sm:inline-flex";

// The hero visual frame (UI-SPEC S1): radius + hairline ring (never a
// border+shadow pair, never a drawn browser/device frame), the 16/10 mobile
// reserve, the >=lg fill height, and the exact right-bleed margin calc
// against the padded container (overflow-x: clip on html/base absorbs the
// scrollbar rounding — no horizontal scrollbar at 1440/1920).
const HERO_FRAME_CLASSES =
  "overflow-hidden rounded-xl ring-1 ring-foreground/10 aspect-[16/10] lg:aspect-auto lg:min-h-[520px] lg:mr-[calc(50%-50vw)]";

// The MOTION-07 unloaded-wash class triple, held as ONE contiguous literal
// OUTSIDE the cn() call (the ListingCard census discipline: the Tailwind
// class sorter reorders cn() string arguments, and the suite pins this
// exact contiguous string). The pulse's keyframes override the declared
// opacity, so the wash stays visibly breathing while unloaded.
const HERO_IMG_UNLOADED_CLASSES = "bg-muted animate-pulse opacity-0";

export function LandingPage() {
  const status = useSession((s) => s.status);
  useDocumentTitle(LANDING_TITLE);
  // Session branch (UI-SPEC Route Arrangement): needs-profile users can
  // browse, so the signed-in variant covers authenticated AND needs-profile;
  // anything else (anonymous — "loading" is owned by the boot splash) gets
  // the signed-out pair. CTAs are Links carrying the Button variants' exact
  // classes — real hrefs for the suite's role+href pins; the nav's actions
  // are quieter than the hero's (default vs lg, same variants).
  const signedIn = status === "authenticated" || status === "needs-profile";
  // MOTION-07 hero fade state (the ListingCard idiom, one boolean per load —
  // the hero src never changes at runtime, so one flip is one fade).
  const [heroLoaded, setHeroLoaded] = useState(false);
  const [heroFailed, setHeroFailed] = useState(false);
  // MOTION-07 buried-raster consult: the callback ref fires during commit
  // (before browser paint), so a cache-hit capture reveals without onLoad
  // and never stays buried at opacity-0 (the UI Considerations error row).
  const consultHeroCache = (img: HTMLImageElement | null) => {
    if (img && img.complete && img.naturalWidth > 0) {
      setHeroLoaded(true);
    }
  };
  const heroShown = Boolean(HERO_IMAGE.src) && !heroFailed;
  return (
    <>
      {/* S0 nav (chrome, not a section — UI-SPEC S0): the shell header's
          exact geometry with the ONE landing container inside as the flex
          row; wordmark left (self-linking the root path via Logo's optional
          `to` prop from 21-01), session-aware actions right. */}
      <header className="sticky top-0 z-40 h-14 border-b border-border bg-card">
        <div
          className={cn(
            LANDING_CONTAINER_CLASSES,
            "flex h-full items-center justify-between",
          )}
        >
          <Logo to="/" />
          <div className="flex items-center gap-4">
            {!signedIn && (
              <Link
                to="/browse"
                className={cn(QUIET_LINK_CLASSES, NAV_QUIET_LINK_CLASSES)}
              >
                {BROWSE_CTA_LABEL}
              </Link>
            )}
            {signedIn ? (
              <Link
                to="/browse"
                className={cn(buttonVariants({ size: "default" }))}
              >
                {OPEN_CTA_LABEL}
              </Link>
            ) : (
              <Link
                to="/auth"
                className={cn(buttonVariants({ size: "default" }))}
              >
                {JOIN_CTA_LABEL}
              </Link>
            )}
          </div>
        </div>
      </header>
      <main>
        {/* S1 hero (the Stage posture — UI-SPEC S1): the section fills the
            first screen under the nav at >=lg; the 5fr/7fr grid is the
            Stage two-track. The ONE mount settle (P20 MOTION-02 enter
            recipe, UI-SPEC Motion row 1) rides the copy block AND the
            visual frame with identical classes — no delay, no stagger; it
            is the page's ONLY entrance animation. */}
        <section className="pt-10 pb-16 lg:min-h-[calc(100dvh-3.5rem)]">
          <div className={LANDING_CONTAINER_CLASSES}>
            <div className="grid gap-8 pt-10 lg:grid-cols-[5fr_7fr] lg:items-center lg:gap-12 lg:pt-16">
              <div className="animate-in duration-(--motion-enter) ease-(--ease-standard) fade-in slide-in-from-bottom-2">
                <h1 className="min-w-0 font-heading text-[2.5rem] leading-[1.1] font-semibold tracking-tight text-balance break-words lg:text-[3.5rem]">
                  {LANDING_HEADLINE}
                </h1>
                <p className="mt-4 text-lg text-muted-foreground">
                  {LANDING_LEAD}
                </p>
                <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                  {signedIn ? (
                    <Link
                      to="/browse"
                      className={cn(buttonVariants({ size: "lg" }))}
                    >
                      {OPEN_CTA_LABEL}
                    </Link>
                  ) : (
                    <>
                      <Link
                        to="/auth"
                        className={cn(buttonVariants({ size: "lg" }))}
                      >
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
              </div>
              {/* The visual 7-track: the reserved frame holds the muted
                  wash while the capture is pending (the HERO_IMAGE seam's
                  empty fields) or after an image error — no broken-image
                  chrome, no collapse; a truthy src mounts the real img
                  instead. */}
              <div
                className={cn(
                  HERO_FRAME_CLASSES,
                  "animate-in duration-(--motion-enter) ease-(--ease-standard) fade-in slide-in-from-bottom-2",
                )}
              >
                {heroShown ? (
                  <img
                    ref={consultHeroCache}
                    src={HERO_IMAGE.src}
                    width={HERO_IMAGE.width}
                    height={HERO_IMAGE.height}
                    fetchPriority="high"
                    decoding="async"
                    alt={HERO_IMAGE_ALT}
                    onLoad={() => setHeroLoaded(true)}
                    onError={() => setHeroFailed(true)}
                    className={cn(
                      "h-full w-full object-cover",
                      "transition-[opacity] duration-(--motion-base) ease-(--ease-standard)",
                      heroLoaded ? "opacity-100" : HERO_IMG_UNLOADED_CLASSES,
                    )}
                  />
                ) : (
                  <div
                    className={cn(HERO_IMG_UNLOADED_CLASSES, "h-full w-full")}
                  />
                )}
              </div>
            </div>
          </div>
        </section>
      </main>
    </>
  );
}

// React.lazy consumes the default export (App.tsx's lazy route); the named
// export above is the module's public contract (the suites consume it by
// name).
export default LandingPage;
