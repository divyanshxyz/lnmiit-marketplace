import { useState } from "react";
import { Link } from "react-router-dom";
import { BadgeCheck } from "lucide-react";
import { cn } from "cn";
import { buttonVariants } from "@/button";
import { Logo } from "@/components/Logo";
import { Separator } from "@/separator";
import { useDocumentTitle } from "../lib/useDocumentTitle";
import { useSession } from "../stores/session";
import { HERO_IMAGE } from "./heroImage";

// The public landing (LAND-01..04 + the responsive/footer half of LAND-06,
// 21-03 — the UI-SPEC's Commit-Discipline commit 3, landing sections): a
// standalone page OUTSIDE AppShell and RequireAuth, lazy-mounted from
// App.tsx as the tree's first lazy route. The five-section hallmark shape
// is complete: S0 nav (chrome, not a section), S1 Stage hero (the 5fr/7fr
// two-track with the MOTION-07 fade over the capture-pending HERO_IMAGE
// seam), S2 trust band naming both address shapes, S3 the three-step
// how-it-works, S4 the closing statement, S5 the colophon footer.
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
// hallmark run's finalization (21-04): both committed candidates evaluated
// inside the picks, the working candidate confirmed — the trust claim up
// top coheres with the real-board signature and the title tail is already
// final (rationale in 21-04-SUMMARY). The landing title equals the static
// <title> tag and the og/twitter mirrors (pinned by the suite's five-surface
// equality test).
const LANDING_TITLE = "LNMIIT Marketplace — the campus marketplace, verified";
const LANDING_HEADLINE = "The campus marketplace, verified.";
const LANDING_LEAD =
  "The peer-to-peer classifieds board for verified LNMIIT institute addresses.";
const OPEN_CTA_LABEL = "Open the marketplace";
const JOIN_CTA_LABEL = "Join the marketplace";
const BROWSE_CTA_LABEL = "Browse listings";
const HERO_IMAGE_ALT =
  "The LNMIIT Marketplace feed — real listings from the campus board.";
const TRUST_HEAD = "Only LNMIIT addresses get in";
const TRUST_LEAD =
  "Sign-in requires an institute address, so every seller and buyer is LNMIIT.";
const TRUST_CHIP_ROOT = "you@lnmiit.ac.in";
const TRUST_CHIP_BRANCH = "26uad23@cse.lnmiit.ac.in";
const TRUST_CAPTION = "Both address shapes sign in.";
const STEPS_HEAD = "How it works";
// The three CONTEXT-locked steps (LAND-02), verbatim from the Copywriting
// Contract.
const STEPS = [
  {
    title: "Verify with your LNMIIT email",
    line: "Sign in with Google or a one-time code sent to your institute address.",
  },
  {
    title: "Browse or post in minutes",
    line: "Search the feed by hostel and category, then post your own with photos.",
  },
  {
    title: "Meet on campus to swap",
    line: "Settle the price in chat, then hand it over between lectures.",
  },
];
const CLOSING_STATEMENT = "The board is already full.";
const CLOSING_SUPPORT =
  "What your batch is selling right now is one click away.";
const FOOTER_TAGLINE = "The LNMIIT campus marketplace.";
const FOOTER_SAFETY_LABEL = "Safety tips";
const FOOTER_SIGN_IN_LABEL = "Sign in";
const FOOTER_CAMPUS_LINE =
  "Made for The LNM Institute of Information Technology, Jaipur.";

// The ONE landing container (UI-SPEC Floor 14): the feed's exact container
// idiom; every section's outer element owns background + vertical padding
// and carries this container inside.
const LANDING_CONTAINER_CLASSES = "mx-auto w-full max-w-6xl px-4 sm:px-6";

// Section heads (UI-SPEC §Typography): 28px -> 40px >=lg, Fraunces, weight
// 600, tracking-tight text-balance.
const SECTION_HEAD_CLASSES =
  "font-heading text-[1.75rem] leading-[1.2] font-semibold tracking-tight text-balance lg:text-[2.5rem]";

// The quiet-link hover recipe (ListingDetailPage breadcrumb idiom) for the
// nav's signed-out browse link; the hidden-below-sm pair rides separately so
// the hero secondary CTA carries the target on mobile (UI-SPEC S0). Weight:
// 400 — the §Typography table locks nav+footer links at body weight (W1 fix;
// the detail page's own breadcrumb keeps its font-medium, this page's table
// governs here), matching FOOTER_LINK_CLASSES below.
const QUIET_LINK_CLASSES =
  "inline-flex w-fit items-center gap-1.5 rounded-sm py-1 text-sm text-muted-foreground transition-colors duration-(--motion-fast) ease-(--ease-standard) hover:text-foreground";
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

// The trust band's address chips (UI-SPEC S2): the 2px stamp-radius
// silhouette echo; mono because a literal address is measured material
// (plain spans — the Badge stamp variant is the sanctioned-but-skipped
// option).
const TRUST_CHIP_CLASSES =
  "rounded-xs border border-border bg-card px-3 py-2 font-mono text-sm text-foreground";

// Footer links ride the quiet-link hover recipe at body weight (UI-SPEC S5).
const FOOTER_LINK_CLASSES =
  "text-muted-foreground transition-colors duration-(--motion-fast) ease-(--ease-standard) hover:text-foreground";

// The session-aware CTA row, shared by the hero (S1) and the closing
// statement (S4) — same labels, same targets, size="lg" (UI-SPEC S4: the
// close mirrors the hero's actions; parity is structural, not coincidental).
function LandingCtaRow({ signedIn }: { signedIn: boolean }) {
  return (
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
            className={cn(buttonVariants({ size: "lg", variant: "outline" }))}
          >
            {BROWSE_CTA_LABEL}
          </Link>
        </>
      )}
    </div>
  );
}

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
                <p className="mt-4 text-lg leading-[1.5] text-muted-foreground">
                  {LANDING_LEAD}
                </p>
                <LandingCtaRow signedIn={signedIn} />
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
        {/* S2 trust band (LAND-03 — UI-SPEC S2): the page's ONLY edge-to-edge
            paper change. Head block left-aligned (this body is asymmetric —
            never centred over it); no eyebrow label — the band opens with
            air. */}
        <section className="bg-secondary py-12 lg:py-16">
          <div className={LANDING_CONTAINER_CLASSES}>
            <h2 className={SECTION_HEAD_CLASSES}>{TRUST_HEAD}</h2>
            <p className="mt-4 text-lg leading-[1.5] text-muted-foreground">
              {TRUST_LEAD}
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <span className={TRUST_CHIP_CLASSES}>{TRUST_CHIP_ROOT}</span>
              <span className={TRUST_CHIP_CLASSES}>{TRUST_CHIP_BRANCH}</span>
            </div>
            <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
              {/* The page's ONE sanctioned accent echo — the verified-stamp
                  ink (UI-SPEC §Color reserved-for list). */}
              <BadgeCheck className="size-4 text-primary" aria-hidden="true" />
              {TRUST_CAPTION}
            </p>
          </div>
        </section>
        {/* S3 how-it-works (LAND-02 — UI-SPEC S3): a REAL ordered list with
            exactly the three CONTEXT-locked stages; no icon tiles, no
            connector lines, no arrows. */}
        <section className="py-12 lg:py-24">
          <div className={LANDING_CONTAINER_CLASSES}>
            <h2 className={SECTION_HEAD_CLASSES}>{STEPS_HEAD}</h2>
            <ol className="mt-8 grid gap-8 sm:grid-cols-3 lg:mt-12">
              {STEPS.map((step, index) => (
                <li key={step.title}>
                  <div className="font-mono text-[28px] font-semibold text-muted-foreground">
                    {index + 1}
                  </div>
                  <h3 className="mt-3 font-heading text-xl leading-[1.2] font-semibold">
                    {step.title}
                  </h3>
                  <p className="mt-2 text-base text-muted-foreground">
                    {step.line}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>
        {/* S4 closing statement (UI-SPEC S4): board paper — NOT a second
            paper-change band (the trust band already spent it). The close is
            the job: no email field, no form. */}
        <section className="py-12 lg:py-16">
          <div className={LANDING_CONTAINER_CLASSES}>
            <h2 className={cn(SECTION_HEAD_CLASSES, "max-w-[30ch]")}>
              {CLOSING_STATEMENT}
            </h2>
            <p className="mt-4 text-lg leading-[1.5] text-muted-foreground">
              {CLOSING_SUPPORT}
            </p>
            <LandingCtaRow signedIn={signedIn} />
          </div>
        </section>
      </main>
      {/* S5 footer (colophon — UI-SPEC S5): wordmark + tagline, the page's
          real links, one campus line under a hairline. The Sign in link
          follows the same session branch as the CTAs (signed-out ONLY). */}
      <footer className="border-t border-border">
        <div className={cn(LANDING_CONTAINER_CLASSES, "py-8 lg:py-12")}>
          <div className="flex flex-wrap items-center justify-between gap-6">
            <div className="flex flex-wrap items-center gap-2">
              <Logo to="/" />
              <p className="text-sm text-muted-foreground">{FOOTER_TAGLINE}</p>
            </div>
            <div className="flex flex-wrap gap-6 text-sm">
              <Link to="/browse" className={FOOTER_LINK_CLASSES}>
                {BROWSE_CTA_LABEL}
              </Link>
              <Link to="/safety" className={FOOTER_LINK_CLASSES}>
                {FOOTER_SAFETY_LABEL}
              </Link>
              {!signedIn && (
                <Link to="/auth" className={FOOTER_LINK_CLASSES}>
                  {FOOTER_SIGN_IN_LABEL}
                </Link>
              )}
            </div>
          </div>
          <Separator />
          <p className="mt-8 text-sm text-muted-foreground">
            {FOOTER_CAMPUS_LINE}
          </p>
        </div>
      </footer>
    </>
  );
}

// React.lazy consumes the default export (App.tsx's lazy route); the named
// export above is the module's public contract (the suites consume it by
// name).
export default LandingPage;
