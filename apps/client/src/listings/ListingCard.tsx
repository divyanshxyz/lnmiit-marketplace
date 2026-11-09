import {
  CONDITION_LABELS,
  type ListingCard as ListingCardData,
  MODERATION_ACTION_LABELS,
  STATUS_LABELS,
  type ListingStatus,
} from "@lnm/shared";
import { Heart, ImagePlus } from "lucide-react";
import { Link } from "react-router-dom";
import { Badge } from "@/badge";
import { Button } from "@/button";
import { Card, CardContent } from "@/card";
import { deliveryUrl } from "../lib/cloudinary";
import { formatPrice } from "../lib/priceFormat";
import { timeAgo } from "../lib/timeAgo";

// D-06 stamp treatment per non-AVAILABLE status (UI-SPEC S2 item 1): SOLD is
// the max-contrast neutral fill, RESERVED/ARCHIVED are outline treatments on a
// translucent backdrop (ARCHIVED muted) so the label stays legible over
// arbitrary cover photos — accent and destructive never enter a stamp.
const STAMP_STYLES: Record<
  Exclude<ListingStatus, "AVAILABLE">,
  { variant: "default" | "outline"; className: string }
> = {
  SOLD: {
    variant: "default",
    className: "border-transparent bg-foreground text-background",
  },
  RESERVED: {
    variant: "outline",
    className: "bg-background/80 backdrop-blur-sm",
  },
  ARCHIVED: {
    variant: "outline",
    className: "bg-background/80 text-muted-foreground backdrop-blur-sm",
  },
};

// D-02 lean card (UI-SPEC S2, fixed 5-part anatomy): (1) aspect-square image,
// (2) ₹ grouped price 16px/600 with 0 = "Free", (3) one-line truncated title
// 14px/400 with the full text in the title attr, (4) hostel Badge secondary +
// condition Badge outline + "Negotiable" Badge secondary ONLY when the flag is
// set, (5) time-ago 14px muted. NO description snippet, NO category chip —
// D-02 locks these out. Phase 3's deferred "status becomes semantic UI" note
// closes HERE (04-04, D-06): an optional status stamp Badge overlays the cover
// top-left ONLY when the payload carries a status ≠ AVAILABLE — feed payloads
// (AVAILABLE-only, D-05) and absent-status payloads render no overlay at all,
// and without a stamp the card is structurally identical (the relative wrapper
// exists only when a stamp does, so the image slot stays the Card's first
// child and the built-in img:first-child rounding applies to the real cover —
// deliveryUrl card preset, 03-07 Task 2 — the 03-02 deferred link). The stamp
// is a non-interactive span nested INSIDE the whole-card Link. The bg-muted
// square survives ONLY as the null-coverPublicId defensive fallback (listings
// enforce >=1 image, D-01 image-dominant feed). Labels come from @lnm/shared —
// never client-invented maps.
//
// D-07 heart (04-05): when the optional `onToggleSave` prop is provided, the
// root becomes a relative wrapper holding the Link PLUS the heart as a SIBLING
// overlay (a button nested in an anchor is invalid HTML — the same
// compose-route reasoning as the My Listings owner row). The 32px icon button
// sits top-2 right-2 over the cover — the top-left corner stays free for the
// D-06 stamp — with the saved state as the phase's only accent fill
// (`fill-primary text-primary`) and the title riding the aria-label only.
// My Listings and the compact strips never pass the prop: absent = the
// structurally identical Phase 3/04-04 card (own listings cannot be favorited).
export function ListingCard({
  listing,
  saved = false,
  heartDisabled = false,
  onToggleSave,
}: {
  listing: ListingCardData;
  /** Pre-checked heart state from the favorites snapshot (04-05). */
  saved?: boolean;
  /** E2/E14: hearts ignore taps while the snapshot loads/errors or a toggle is
   * in flight — no save races the snapshot, no double-toggle. */
  heartDisabled?: boolean;
  /** D-07: when provided, the heart overlay renders as a sibling of the card
   * Link; absent keeps the Phase 3/04-04 card byte-identical. */
  onToggleSave?: () => void;
}) {
  const stampStatus =
    listing.status && listing.status !== "AVAILABLE" ? listing.status : null;
  // D-09 tombstone stamp (06-05): the /mine widening's moderatorRemoved marker
  // owns the single "Taken down" stamp — the SOLD-stamp neutral fill (stamps
  // stay neutral, red stays actions-only, the 05 offer-chip precedent), label
  // from the shared MODERATION_ACTION_LABELS map. The lifecycle status stamp
  // is SUPPRESSED on marker rows (a tombstone has no status — one stamp, not
  // two); an absent marker renders the structurally identical pre-phase card
  // (the D-06 conditional-render rule: never an empty stamp shell).
  const moderatorRemoved = listing.moderatorRemoved === true;
  const stamp = moderatorRemoved ? (
    <Badge className="absolute top-2 left-2 border-transparent bg-foreground text-background">
      {MODERATION_ACTION_LABELS.TAKEDOWN}
    </Badge>
  ) : stampStatus ? (
    <Badge
      variant={STAMP_STYLES[stampStatus].variant}
      className={`absolute top-2 left-2 ${STAMP_STYLES[stampStatus].className}`}
    >
      {STATUS_LABELS[stampStatus]}
    </Badge>
  ) : null;
  const cover = listing.coverPublicId ? (
    <img
      src={deliveryUrl(listing.coverPublicId, "card")}
      alt=""
      loading="lazy"
      decoding="async"
      className="aspect-square w-full object-cover"
    />
  ) : (
    <div className="flex aspect-square w-full items-center justify-center bg-muted text-muted-foreground">
      <ImagePlus aria-hidden="true" />
    </div>
  );
  const body = (
    <Card
      size="sm"
      className="h-full pt-0 transition-all duration-150 hover:ring-foreground/20"
    >
      {/* (1) image — real cover via the fixed card transform; null cover keeps
            the defensive muted square (fallback only). The stamp renders ONLY
            with a present overlay source (moderatorRemoved marker or a
            non-AVAILABLE status), inside a relative wrapper; without one the
            cover stays the Card's first child. */}
      {stamp ? (
        <div className="relative">
          {cover}
          {stamp}
        </div>
      ) : (
        cover
      )}
      <CardContent className="flex flex-1 flex-col gap-1">
        {/* (2) price */}
        <p className="text-base font-semibold">{formatPrice(listing.price)}</p>
        {/* (3) title */}
        <p className="truncate text-sm" title={listing.title}>
          {listing.title}
        </p>
        {/* (4) meta row — flex-wrap, 4px gaps, unbroken pills */}
        <div className="flex flex-wrap items-center gap-1">
          <Badge variant="secondary" className="whitespace-nowrap">
            {listing.hostel}
          </Badge>
          <Badge variant="outline" className="whitespace-nowrap">
            {CONDITION_LABELS[listing.condition]}
          </Badge>
          {listing.negotiable && (
            <Badge variant="secondary" className="whitespace-nowrap">
              Negotiable
            </Badge>
          )}
        </div>
        {/* (5) time-ago — pinned to bottom baseline across row */}
        <p className="mt-auto pt-0.5 text-sm text-muted-foreground">
          {timeAgo(listing.createdAt)}
        </p>
      </CardContent>
    </Card>
  );
  const link = (
    <Link
      to={`/listings/${listing.slug}`}
      className="block h-full rounded-xl transition-transform duration-150 outline-none hover:-translate-y-0.5 focus-visible:ring-3 focus-visible:ring-ring/50"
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
        className="absolute top-2 right-2 rounded-full bg-background/80 backdrop-blur-sm after:absolute after:-inset-1.5 after:content-['']"
        aria-pressed={saved}
        aria-label={
          saved ? `Remove ${listing.title} from saved` : `Save ${listing.title}`
        }
        disabled={heartDisabled}
        onClick={onToggleSave}
      >
        <Heart
          aria-hidden="true"
          className={saved ? "fill-primary text-primary" : "text-foreground"}
        />
      </Button>
    </div>
  );
}
