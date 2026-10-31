import {
  CONDITION_LABELS,
  type ListingCard as ListingCardData,
  STATUS_LABELS,
  type ListingStatus,
} from "@lnm/shared";
import { ImagePlus } from "lucide-react";
import { Link } from "react-router-dom";
import { Badge } from "@/badge";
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
export function ListingCard({ listing }: { listing: ListingCardData }) {
  const stampStatus =
    listing.status && listing.status !== "AVAILABLE" ? listing.status : null;
  const cover = listing.coverPublicId ? (
    <img
      src={deliveryUrl(listing.coverPublicId, "card")}
      alt=""
      className="aspect-square w-full object-cover"
    />
  ) : (
    <div className="bg-muted text-muted-foreground flex aspect-square w-full items-center justify-center">
      <ImagePlus aria-hidden="true" />
    </div>
  );
  return (
    <Link
      to={`/listings/${listing.slug}`}
      className="focus-visible:ring-ring/50 block h-full rounded-xl outline-none focus-visible:ring-3"
    >
      <Card size="sm" className="h-full pt-0">
        {/* (1) image — real cover via the fixed card transform; null cover keeps
            the defensive muted square (fallback only). The D-06 stamp renders
            ONLY with a present, non-AVAILABLE status, inside a relative
            wrapper; without one the cover stays the Card's first child. */}
        {stampStatus ? (
          <div className="relative">
            {cover}
            <Badge
              variant={STAMP_STYLES[stampStatus].variant}
              className={`absolute top-2 left-2 ${STAMP_STYLES[stampStatus].className}`}
            >
              {STATUS_LABELS[stampStatus]}
            </Badge>
          </div>
        ) : (
          cover
        )}
        <CardContent className="flex flex-col gap-1">
          {/* (2) price */}
          <p className="text-base font-semibold">
            {formatPrice(listing.price)}
          </p>
          {/* (3) title */}
          <p className="truncate text-sm" title={listing.title}>
            {listing.title}
          </p>
          {/* (4) meta row — flex-wrap, 4px gaps */}
          <div className="flex flex-wrap gap-1">
            <Badge variant="secondary">{listing.hostel}</Badge>
            <Badge variant="outline">
              {CONDITION_LABELS[listing.condition]}
            </Badge>
            {listing.negotiable && (
              <Badge variant="secondary">Negotiable</Badge>
            )}
          </div>
          {/* (5) time-ago */}
          <p className="text-muted-foreground text-sm">
            {timeAgo(listing.createdAt)}
          </p>
        </CardContent>
      </Card>
    </Link>
  );
}
