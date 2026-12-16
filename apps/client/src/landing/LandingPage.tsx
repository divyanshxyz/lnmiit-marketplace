import { useState } from "react";
import { Link } from "react-router-dom";
import { BadgeCheck } from "lucide-react";
import { cn } from "cn";
import { buttonVariants } from "@/button";
import { Logo } from "@/components/Logo";
import { Separator } from "@/separator";
import { useDocumentTitle } from "../lib/useDocumentTitle";
import { useSession } from "../stores/session";
import { useTheme } from "../stores/theme";
import {
  HERO_IMAGE,
  HERO_IMAGE_DARK,
  HERO_IMAGE_MOBILE,
  HERO_IMAGE_MOBILE_DARK,
} from "./heroImage";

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
const HERO_FIGCAPTION = "Real listings from the LNMIIT campus board.";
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

// The ONE landing container (DESIGN.md max-w-7xl + Floor 14): every
// section's outer element owns background + vertical padding and carries this
// container inside so 1920 gutters grow cleanly while content caps at 1280px.
const LANDING_CONTAINER_CLASSES =
  "mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8";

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

// The hero visual frame (Ledge showcase plate): crisp bg-card mat + radius +
// hairline ring (never a drawn browser/device frame, never a card-in-card),
// keeping the entire 4-column campus feed un-sliced inside the container
// without viewport bleed clipping.
const HERO_FRAME_CLASSES =
  "overflow-hidden rounded-xl bg-card p-1.5 ring-1 ring-foreground/10 sm:p-2.5";

// The MOTION-07 unloaded-wash class triple, held as ONE contiguous literal
// OUTSIDE the cn() call (the ListingCard census discipline).
const HERO_IMG_UNLOADED_CLASSES = "bg-muted animate-pulse opacity-0";

// The trust band's address chips: 2px stamp-radius silhouette in mono.
// dark:bg-accent lifts chips above the darker-mode band well so surface
// elevation stays lighter than its surrounding container in both themes, and
// dark:border-input/50 keeps hairlines crisp against the dark band.
const TRUST_CHIP_CLASSES =
  "rounded-xs border border-border bg-card px-3 py-2 font-mono text-sm text-foreground dark:border-input/50 dark:bg-accent";

// Footer links ride the quiet-link hover recipe at body weight (UI-SPEC S5).
const FOOTER_LINK_CLASSES =
  "text-muted-foreground transition-colors duration-(--motion-fast) ease-(--ease-standard) hover:text-foreground";

// The session-aware CTA row, shared by hero (filled primary = ONE filled
// accent CTA page-wide per Finish F4) and closing statement (outlined primary
// beside borderless ghost secondary so hierarchy holds without a second
// filled primary or extra paper-change band).
function LandingCtaRow({
  signedIn,
  className,
  primaryVariant = "default",
  secondaryVariant = "outline",
}: {
  signedIn: boolean;
  className?: string;
  primaryVariant?: "default" | "outline";
  secondaryVariant?: "outline" | "ghost";
}) {
  return (
    <div className={cn("mt-5 flex flex-wrap gap-2.5 sm:gap-3", className)}>
      {signedIn ? (
        <Link
          to="/browse"
          className={cn(
            buttonVariants({ size: "lg", variant: primaryVariant }),
          )}
        >
          {OPEN_CTA_LABEL}
        </Link>
      ) : (
        <>
          <Link
            to="/auth"
            className={cn(
              buttonVariants({ size: "lg", variant: primaryVariant }),
            )}
          >
            {JOIN_CTA_LABEL}
          </Link>
          <Link
            to="/browse"
            className={cn(
              buttonVariants({ size: "lg", variant: secondaryVariant }),
            )}
          >
            {BROWSE_CTA_LABEL}
          </Link>
        </>
      )}
    </div>
  );
}

type HeroAsset = typeof HERO_IMAGE;

function HeroPicture({
  desktopAsset,
  mobileAsset,
}: {
  desktopAsset: HeroAsset;
  mobileAsset: HeroAsset;
}) {
  // MOTION-07 hero fade state (the ListingCard idiom, one boolean per load —
  // keying HeroPicture on desktopAsset.src resets cleanly on theme toggle).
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
  const heroShown = Boolean(desktopAsset.src) && !heroFailed;

  if (!heroShown) {
    return <div className={cn(HERO_IMG_UNLOADED_CLASSES, "h-full w-full")} />;
  }

  return (
    <picture className="block h-full w-full">
      {mobileAsset.src && (
        <source
          media="(max-width: 639px)"
          srcSet={mobileAsset.src}
          width={mobileAsset.width}
          height={mobileAsset.height}
        />
      )}
      <img
        ref={consultHeroCache}
        src={desktopAsset.src}
        width={desktopAsset.width}
        height={desktopAsset.height}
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
    </picture>
  );
}

export function LandingPage() {
  const status = useSession((s) => s.status);
  const resolvedTheme = useTheme((s) => s.resolved);
  useDocumentTitle(LANDING_TITLE);
  // Session branch (UI-SPEC Route Arrangement): needs-profile users can
  // browse, so the signed-in variant covers authenticated AND needs-profile;
  // anything else (anonymous — "loading" is owned by the boot splash) gets
  // the signed-out pair. CTAs are Links carrying the Button variants' exact
  // classes — real hrefs for the suite's role+href pins; the nav's actions
  // are quieter than the hero's (default vs lg, same variants).
  const signedIn = status === "authenticated" || status === "needs-profile";
  const desktopAsset =
    resolvedTheme === "dark" && HERO_IMAGE.src && HERO_IMAGE_DARK.src
      ? HERO_IMAGE_DARK
      : HERO_IMAGE;
  const mobileAsset =
    resolvedTheme === "dark" && HERO_IMAGE_MOBILE_DARK.src
      ? HERO_IMAGE_MOBILE_DARK
      : HERO_IMAGE_MOBILE;
  return (
    <div className="landing-page">
      {/* S0 nav (editorial masthead — non-sticky so it never stacks over the
          feed screenshot's own navbar; outline nav action keeps hero as the
          page's single filled primary CTA). */}
      <header className="h-14 border-b border-border bg-background">
        <div
          className={cn(
            LANDING_CONTAINER_CLASSES,
            "flex h-full items-center justify-between gap-2",
          )}
        >
          <Logo
            to="/"
            className="gap-1.5 text-xs sm:gap-2.5 sm:text-base [&_[data-slot=logo-mark]]:size-7 sm:[&_[data-slot=logo-mark]]:size-8"
          />
          <div className="flex shrink-0 items-center gap-3 sm:gap-4">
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
                className={cn(
                  buttonVariants({ size: "default", variant: "outline" }),
                  "px-2.5 text-xs sm:text-sm",
                )}
              >
                {OPEN_CTA_LABEL}
              </Link>
            ) : (
              <Link
                to="/auth"
                className={cn(
                  buttonVariants({ size: "default", variant: "outline" }),
                  "px-2.5 text-xs sm:text-sm",
                )}
              >
                {JOIN_CTA_LABEL}
              </Link>
            )}
          </div>
        </div>
      </header>
      <main>
        {/* S1 hero (Stage posture — 4fr/8fr asymmetric split inside the capped
            max-w-7xl container so the full un-cropped 16:10 feed plate sits
            beside the copy stack with zero horizontal bleed slicing and fits
            completely inside both 1280x800 and 1440x900). */}
        <section className="pt-8 pb-12 sm:pt-10 sm:pb-14 lg:flex lg:min-h-[calc(100dvh-3.5rem)] lg:items-center lg:py-12">
          <div className={LANDING_CONTAINER_CLASSES}>
            <div className="grid gap-8 lg:grid-cols-[4fr_8fr] lg:items-center lg:gap-10">
              <div className="duration-(--motion-enter) ease-(--ease-standard) fade-in slide-in-from-bottom-2 motion-safe:animate-in">
                <h1 className="min-w-0 font-heading text-[2.25rem] leading-[1.08] font-semibold tracking-tight text-balance break-words sm:text-[2.75rem] lg:text-[3.125rem] lg:leading-[1.06]">
                  {LANDING_HEADLINE}
                </h1>
                <p className="mt-4 max-w-[38ch] text-base leading-[1.5] text-muted-foreground sm:text-lg">
                  {LANDING_LEAD}
                </p>
                <LandingCtaRow signedIn={signedIn} className="mt-6" />
              </div>
              {/* Framed product plate: theme-matched desktop (16:10) and mobile
                  (65:94) feed captures inside a bg-card noticeboard bezel so
                  both light and dark canvases harmonize without header echo. */}
              <figure
                data-slot="hero-frame"
                className={cn(
                  HERO_FRAME_CLASSES,
                  "duration-(--motion-enter) ease-(--ease-standard) fade-in slide-in-from-bottom-2 motion-safe:animate-in",
                )}
              >
                <div className="aspect-[65/94] w-full overflow-hidden rounded-lg sm:aspect-[16/10]">
                  <HeroPicture
                    key={desktopAsset.src}
                    desktopAsset={desktopAsset}
                    mobileAsset={mobileAsset}
                  />
                </div>
                <figcaption className="px-1 pt-2 text-xs text-muted-foreground">
                  {HERO_FIGCAPTION}
                </figcaption>
              </figure>
            </div>
          </div>
        </section>
        {/* S2 trust band (LAND-03): the page's ONLY edge-to-edge paper-change
            band, split across 12 columns so head/lead anchor left and the
            institute address specimens + verified echo balance the right. */}
        <section className="border-y border-border bg-secondary py-12 lg:py-16 dark:border-input/50">
          <div className={LANDING_CONTAINER_CLASSES}>
            <div className="grid gap-8 md:grid-cols-12 md:items-center md:gap-10 lg:gap-12">
              <div className="md:col-span-6">
                <h2 className={SECTION_HEAD_CLASSES}>{TRUST_HEAD}</h2>
                <p className="mt-4 max-w-[44ch] text-base leading-[1.5] text-muted-foreground sm:text-lg">
                  {TRUST_LEAD}
                </p>
              </div>
              <div className="md:col-span-6 md:border-l md:border-border md:pl-10 lg:pl-12 dark:md:border-input/50">
                <div className="flex flex-wrap gap-3">
                  <span className={TRUST_CHIP_CLASSES}>{TRUST_CHIP_ROOT}</span>
                  <span className={TRUST_CHIP_CLASSES}>
                    {TRUST_CHIP_BRANCH}
                  </span>
                </div>
                <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
                  {/* The page's ONE sanctioned accent echo — verified-stamp ink. */}
                  <BadgeCheck
                    className="size-4 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  {TRUST_CAPTION}
                </p>
              </div>
            </div>
          </div>
        </section>
        {/* S3 how-it-works (LAND-02): editorial index split — left head
            column beside full-measure hairline-divided ordered list rows. */}
        <section className="pt-16 pb-10 lg:pt-24 lg:pb-14">
          <div className={LANDING_CONTAINER_CLASSES}>
            <div className="grid gap-8 lg:grid-cols-12 lg:items-start lg:gap-12">
              <div className="lg:col-span-4">
                <h2 className={SECTION_HEAD_CLASSES}>{STEPS_HEAD}</h2>
              </div>
              <ol className="divide-y divide-border border-t border-border lg:col-span-8">
                {STEPS.map((step, index) => (
                  <li
                    key={step.title}
                    className="grid gap-2 py-6 sm:grid-cols-[2.5rem_minmax(0,15rem)_minmax(0,1fr)] sm:items-baseline sm:gap-6 sm:py-7"
                  >
                    <span className="font-mono text-lg font-semibold text-muted-foreground tabular-nums">
                      {index + 1}
                    </span>
                    <h3 className="min-w-0 font-heading text-lg leading-[1.25] font-semibold sm:text-xl">
                      {step.title}
                    </h3>
                    <p className="min-w-0 text-base leading-[1.5] text-muted-foreground">
                      {step.line}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>
        {/* S4 closing statement: unboxed asymmetric statement anchored by a
            top hairline rule (144px+ seam from S3; never a second paper-change
            band and never a white card on tinted ground). */}
        <section className="pt-0 pb-16 lg:pb-24">
          <div className={LANDING_CONTAINER_CLASSES}>
            <div className="grid gap-6 border-t border-border pt-10 lg:grid-cols-[7fr_5fr] lg:items-center lg:gap-10 lg:pt-14">
              <div>
                <h2 className={cn(SECTION_HEAD_CLASSES, "max-w-[24ch]")}>
                  {CLOSING_STATEMENT}
                </h2>
                <p className="mt-3 max-w-[44ch] text-base leading-[1.5] text-muted-foreground sm:text-lg">
                  {CLOSING_SUPPORT}
                </p>
              </div>
              <div className="lg:flex lg:justify-end">
                <LandingCtaRow
                  signedIn={signedIn}
                  className="mt-0"
                  primaryVariant="outline"
                  secondaryVariant="ghost"
                />
              </div>
            </div>
          </div>
        </section>
      </main>
      {/* S5 footer (colophon): stacked wordmark + tagline left, quiet links
          right, symmetric hairline separator above campus line. */}
      <footer className="border-t border-border bg-background">
        <div className={cn(LANDING_CONTAINER_CLASSES, "py-8 lg:py-12")}>
          <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex flex-col gap-2">
              <Logo to="/" />
              <p className="text-sm text-muted-foreground">{FOOTER_TAGLINE}</p>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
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
          <Separator className="my-6" />
          <p className="text-sm text-muted-foreground">{FOOTER_CAMPUS_LINE}</p>
        </div>
      </footer>
    </div>
  );
}

// React.lazy consumes the default export (App.tsx's lazy route); the named
// export above is the module's public contract (the suites consume it by
// name).
export default LandingPage;
