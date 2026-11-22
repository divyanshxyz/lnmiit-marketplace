import {
  CONDITION_LABELS,
  type ListingCard as ListingCardData,
  MODERATION_ACTION_LABELS,
  STATUS_LABELS,
  type ListingStatus,
} from "@lnm/shared";
import { Heart, ImagePlus, Images } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Badge } from "@/badge";
import { Button } from "@/button";
import { Card, CardContent } from "@/card";
import { cn } from "cn";
import { deliveryUrl } from "../lib/cloudinary";
import { formatPrice } from "../lib/priceFormat";
import { timeAgo } from "../lib/timeAgo";

// 10-UI-SPEC §3 "ListingCard — THE anatomy mint": the semantic stamp ink set
// (UI-03) on the Badge stamp variant (the 2px rounded-xs ink-stamp signature
// minted in this phase's token commit). SOLD/Taken-down are the max-contrast
// neutral FILL (the ink-drenched stamp); RESERVED/ARCHIVED are ink-on-backdrop
// stamps (warning ink / muted ink) riding an OPAQUE bg-background backdrop —
// the earlier bg-background/80 recipe failed WCAG 1.4.3 in dark theme over
// bright cover photos (20% bleed converges the chip to mid-grey where the
// light inks compute 2.40:1 / 1.60:1; light RESERVED was 4.45:1 on black).
// AVAILABLE joins the map on the success ink over the same opaque backdrop
// (the D-05 live ink — realized on my-listings/saved cards through the
// stampAllStatuses opt-in below; feed/detail/strip keep the D-05 rule that
// AVAILABLE never stamps by default). Accent and destructive never enter a
// stamp.
const STAMP_STYLES: Record<
  ListingStatus,
  { variant: "stamp"; className: string }
> = {
  AVAILABLE: {
    variant: "stamp",
    className: "text-success bg-background",
  },
  SOLD: {
    variant: "stamp",
    className: "border-transparent bg-foreground text-background",
  },
  RESERVED: {
    variant: "stamp",
    className: "text-warning bg-background",
  },
  ARCHIVED: {
    variant: "stamp",
    className: "text-muted-foreground bg-background",
  },
};

// The MOTION-07 unloaded-cover class triple, held as ONE contiguous literal
// OUTSIDE the cn() call: the Tailwind class sorter reorders cn() string
// arguments (it emitted the differently-ordered pair during formatting), and
// the phase census keys on this exact contiguous string as the unloaded-state
// contract.
const COVER_UNLOADED_CLASSES = "bg-muted animate-pulse opacity-0";

// D-02 lean card, re-anatomized to the 10-UI-SPEC §3 row table (G-09-2: the
// marketplace's one bright element — the densest-contract surface, visibly
// transformed). Fixed anatomy, top to bottom: (1) aspect-square cover, (2) the
// ONE ₹ format in Geist Mono tabular figures at 20px/600 (gazette bake,
// 2026-11-11 — supersedes the 16px rung; "Free" at 0, formatPrice unchanged)
// with negotiable as QUIET muted text on the same line —
// never a badge (UI-02), (3) one-line truncated title 14px/400 with the full
// text in the title attr, (4) ONE merged meta row — condition outline (browse
// parity: the condition filter needs visible values) → hostel secondary (the
// kraft chip IS the seller trust signal: the only seller-adjacent datum on the
// wire; no per-card Verified stamp, no invented ratings) → muted time-ago
// (the visible density delta: v1's stacked badges-row + time-ago paragraph
// become one row), and the cover overlays: the D-06 status stamp top-left, the
// photo-count chip (UI-01, server-derived imageCount — renders ONLY when > 1;
// "1" is noise, an absent field renders none) bottom-right. NO description
// snippet, NO category chip — D-02 locks these out.
//
// D-06 stamp treatment (04-04, D-06): the stamp overlays the cover top-left
// when the payload carries a status ≠ AVAILABLE — feed payloads
// (AVAILABLE-only, D-05) and absent-status payloads render no stamp at all.
// The stampAllStatuses opt-in (UI-08/09 — my-listings and saved pass it)
// widens the render to EVERY payload status including AVAILABLE (the D-05
// live ink); without the prop the gate is byte-identical to the feed rule.
// Labels come from @lnm/shared — never client-invented maps. The stamp is a
// non-interactive span nested INSIDE the whole-card Link.
//
// SOLD dimming (UI-03): a SOLD (or moderator-removed) listing's cover img dims
// to opacity-60 — opacity only, transform-free, motion-safe, both themes. The
// stamp and chip are sibling overlays and stay full-contrast.
//
// Zero-churn wrapper rule (10-UI-SPEC §3, updated from 04-04): the relative
// cover wrapper exists when ANY overlay renders — a stamp OR the count chip;
// with neither, the img stays the Card's first child and the built-in
// img:first-child rounding applies (deliveryUrl card preset, 03-07 Task 2 —
// the 03-02 deferred link). The bg-muted square survives as the fallback for
// BOTH a null coverPublicId and a failed cover load (listings enforce >=1
// image, D-01 image-dominant feed — see the cover states at the img).
//
// D-07 heart (04-05): when the optional `onToggleSave` prop is provided, the
// root becomes a relative wrapper holding the Link PLUS the heart as a SIBLING
// overlay (a button nested in an anchor is invalid HTML — the same
// compose-route reasoning as the My Listings owner row). The 32px icon button
// sits top-2 right-2 over the cover — the top-left corner stays free for the
// D-06 stamp — with the saved state as the heart's accent fill
// (`fill-primary text-primary`) and the title riding the aria-label only.
// Hardening (audit P3): the heart dims via aria-disabled, not native disabled —
// it stays focusable/discoverable while the snapshot loads/errors, and the tap
// gate stays the same heartDisabled flag (E2/E14 race safety unchanged). Its
// backdrop is bg-background/90: the icon is non-text ink, and the extra 10%
// opacity buys dark-theme worst-case margin without going fully opaque.
// My Listings and the compact strips never pass the prop: absent = the
// structurally identical bare-Link card (own listings cannot be favorited).
//
// Hover (UI-15 — the milestone's first transition; the motion tokens +
// reduced-motion kill-switch landed in this phase's token commit, so no
// transition animates unguarded): the whole card is a color surface-step
// bg-card → bg-accent under group-hover (the Link is the group) riding
// transition-colors on the motion tokens. No scale, no lift, no shadow bloom,
// no image zoom — grid rhythm arises from real content differences (dimmed
// sold rows, count-chip presence, stamp presence), never from forced
// uniformity. This supersedes the ad-hoc translate-lift/ring-bloom hover
// (UI-15: a surface step, never scale-lift).
export function ListingCard({
  listing,
  saved = false,
  heartDisabled = false,
  onToggleSave,
  stampAllStatuses = false,
}: {
  listing: ListingCardData;
  /** Pre-checked heart state from the favorites snapshot (04-05). */
  saved?: boolean;
  /** E2/E14: hearts ignore taps while the snapshot loads/errors or a toggle is
   * in flight — no save races the snapshot, no double-toggle. */
  heartDisabled?: boolean;
  /** D-07: when provided, the heart overlay renders as a sibling of the card
   * Link; absent keeps the structurally identical bare-Link card. */
  onToggleSave?: () => void;
  /** UI-08/09 opt-in: my-listings and saved pass it so every payload status
   * stamps — AVAILABLE joins the render on the D-05 success ink. Default
   * false keeps the feed/detail/strip gate byte-identical to the D-05 rule
   * (AVAILABLE never stamps). */
  stampAllStatuses?: boolean;
}) {
  const stampStatus =
    listing.status && (listing.status !== "AVAILABLE" || stampAllStatuses)
      ? listing.status
      : null;
  // D-09 tombstone stamp (06-05): the /mine widening's moderatorRemoved marker
  // owns the single "Taken down" stamp — the SOLD neutral fill on the stamp
  // variant (stamps stay neutral, red stays actions-only, the 05 offer-chip
  // precedent), label from the shared MODERATION_ACTION_LABELS map. The
  // lifecycle status stamp is SUPPRESSED on marker rows (a tombstone has no
  // status — one stamp, not two); an absent marker renders the structurally
  // identical pre-phase card (the D-06 conditional-render rule: never an empty
  // stamp shell).
  const moderatorRemoved = listing.moderatorRemoved === true;
  const stamp = moderatorRemoved ? (
    <Badge
      variant="stamp"
      className="absolute top-2 left-2 border-transparent bg-foreground text-background"
    >
      {MODERATION_ACTION_LABELS.TAKEDOWN}
    </Badge>
  ) : stampStatus ? (
    <Badge
      variant={STAMP_STYLES[stampStatus].variant}
      className={cn(
        "absolute top-2 left-2",
        STAMP_STYLES[stampStatus].className,
      )}
    >
      {STATUS_LABELS[stampStatus]}
    </Badge>
  ) : null;
  // Photo-count chip (UI-01, 10-UI-SPEC §3): the server-derived imageCount —
  // the client computes nothing and trusts it for nothing but this chip. It
  // renders ONLY when the count is 2 or more ("1" is noise; an absent field —
  // stale payload or a bare row — renders none). Count numeral only: no word,
  // no invented total. The Images icon's size-3.5 is primitive-internal (the
  // checker-reconciled exception; the composed-surface one-size rule governs
  // surface icons, not primitive internals — the badge [&>svg]:size-3!
  // precedent).
  const countChip =
    listing.imageCount && listing.imageCount > 1 ? (
      // Polish (critique P2): the chip carries the Card's own hairline — on a
      // same-tone photo a tone-only pill vanishes, and the system's flat depth
      // is a border's job, never tone alone.
      <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-background px-2 ring-1 ring-foreground/10">
        <Images aria-hidden="true" className="size-3.5" />
        <span className="font-mono text-xs">{listing.imageCount}</span>
      </span>
    ) : null;
  // SOLD dimming (UI-03): the cover img alone dims; the overlays stay
  // full-contrast.
  const dimmed = stampStatus === "SOLD" || moderatorRemoved;
  // Cover loading/error states (critique P1 — the feed's dominant element was
  // its most fragile; MOTION-07 20-04 redesigns the swap into a fade): the
  // img IS the skeleton — the unloaded state is the pulsing muted triple (the
  // COVER_UNLOADED_CLASSES constant above), the pulse keyframes overriding
  // the declared opacity-0 so the muted square stays visibly pulsing (the
  // cycle reads 0 → 0.5 → 0 — the expected Pitfall-2 rendering, observed at
  // the both-theme walk) — and
  // the loaded flip fades the photo in at --motion-base over the reserved
  // cell. onError still swaps the img for the bg-muted + ImagePlus fallback,
  // so an unavailable photo renders exactly the null-cover square instead of
  // the browser's broken-image glyph. The buried-raster rule: the loaded
  // detector consults img.complete && img.naturalWidth > 0 through a
  // commit-phase callback ref IN ADDITION to onLoad — a cache-hit image
  // completes before React attaches handlers and would otherwise stay buried
  // at opacity-0 forever; complete alone is insufficient (it is also true for
  // broken images), naturalWidth > 0 distinguishes decoded rasters. The img
  // stays the Card's first child (zero-churn wrapper rule untouched), the
  // aspect-square box reserves the cell so the grid never shifts while bytes
  // are in flight, and failed/loaded ride the src string (key={coverSrc}
  // remounts per photo — one fade per load), so a reused instance renders a
  // fresh cover honestly.
  const [failedCoverSrc, setFailedCoverSrc] = useState<string | null>(null);
  const [loadedCoverSrc, setLoadedCoverSrc] = useState<string | null>(null);
  const coverSrc = listing.coverPublicId
    ? deliveryUrl(listing.coverPublicId, "card")
    : null;
  // MOTION-07 buried-raster consult: the callback ref fires during commit
  // (before browser paint), so a cache-hit cover reveals without an
  // invisible frame. Re-fires harmlessly when the inline identity changes —
  // the recorded state is idempotent per src.
  const consultCoverCache = (img: HTMLImageElement | null) => {
    if (img && img.complete && img.naturalWidth > 0) {
      setLoadedCoverSrc(coverSrc);
    }
  };
  const cover =
    coverSrc && failedCoverSrc !== coverSrc ? (
      <img
        key={coverSrc}
        ref={consultCoverCache}
        src={coverSrc}
        alt=""
        loading="lazy"
        decoding="async"
        onLoad={() => setLoadedCoverSrc(coverSrc)}
        onError={() => setFailedCoverSrc(coverSrc)}
        className={cn(
          "aspect-square w-full object-cover",
          "transition-[opacity] duration-(--motion-base) ease-(--ease-standard)",
          loadedCoverSrc === coverSrc
            ? dimmed
              ? "opacity-60"
              : "opacity-100"
            : COVER_UNLOADED_CLASSES,
        )}
      />
    ) : (
      <div className="flex aspect-square w-full items-center justify-center bg-muted text-muted-foreground">
        <ImagePlus aria-hidden="true" />
      </div>
    );
  const body = (
    <Card className="h-full pt-0 transition-colors duration-(--motion-fast) ease-(--ease-standard) group-hover:bg-accent">
      {/* (1) image — real cover via the fixed card transform, skeleton-toned
            until load and fallback-swapped on error; a null cover or a failed
            load keeps the defensive muted square. The relative wrapper
            exists when ANY overlay renders (stamp OR count chip — the
            10-UI-SPEC zero-churn update); with neither, the cover stays the
            Card's first child. */}
      {stamp || countChip ? (
        <div className="relative">
          {cover}
          {stamp}
          {countChip}
        </div>
      ) : (
        cover
      )}
      <CardContent className="flex flex-1 flex-col gap-2">
        {/* (2) price — mono tabular figures at 16px/600 (10-UI-SPEC
              Typography: the single biggest card-scannability change);
              negotiable is quiet muted text on the same line, never a badge
              (UI-02). Adapt (critique P1): the separating space lives OUTSIDE
              the whitespace-nowrap span, so a narrow 2-col card breaks BEFORE
              the suffix — "₹12,499" / "· Negotiable" — and the middot can
              never orphan onto the price line. */}
        <p className="font-mono text-xl font-semibold tracking-[-0.02em] tabular-nums">
          {formatPrice(listing.price)}
          {listing.negotiable && (
            <>
              {" "}
              <span className="text-sm font-normal whitespace-nowrap text-muted-foreground">
                {"· Negotiable"}
              </span>
            </>
          )}
        </p>
        {/* (3) title — h3 so screen-reader users can navigate listings by
              heading (audit P2); the frozen truncate + title attr + 14px/400
              classes are unchanged. */}
        <h3 className="truncate text-sm" title={listing.title}>
          {listing.title}
        </h3>
        {/* (4) meta row — gazette bake (live variant 3 ACCEPTED 2026-11-11):
              the badge pair demotes to ONE quiet text run — condition first
              (browse parity: the condition filter still needs visible values),
              the kraft hostel chip rides as plain text (the trust signal now
              lives in the detail seller strip), and time-ago pins right in
              mono tabular figures. mt-auto keeps the row pinned to the bottom
              baseline across a grid row; flex-wrap keeps narrow 2-col cards
              honest — when the run doesn't fit, time-ago wraps to its own
              line uniformly instead of ragging mid-row (the critique-P1
              intent, carried over). */}
        <div className="mt-auto flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 pt-1 text-xs text-muted-foreground">
          <span className="whitespace-nowrap">
            {CONDITION_LABELS[listing.condition]} · {listing.hostel}
          </span>
          <span className="ml-auto font-mono tabular-nums">
            {timeAgo(listing.createdAt)}
          </span>
        </div>
      </CardContent>
    </Card>
  );
  const link = (
    <Link
      to={`/listings/${listing.slug}`}
      className="group block h-full rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {body}
    </Link>
  );
  if (!onToggleSave) {
    return link;
  }
  return (
    <div className="relative h-full">
      {link}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="absolute top-2 right-2 rounded-full bg-background/90 backdrop-blur-sm after:absolute after:-inset-1.5 after:content-[''] aria-disabled:opacity-50"
        aria-pressed={saved}
        aria-label={
          saved ? `Remove ${listing.title} from saved` : `Save ${listing.title}`
        }
        aria-disabled={heartDisabled}
        onClick={heartDisabled ? undefined : onToggleSave}
      >
        <Heart
          aria-hidden="true"
          className={saved ? "fill-primary text-primary" : "text-foreground"}
        />
      </Button>
    </div>
  );
}
