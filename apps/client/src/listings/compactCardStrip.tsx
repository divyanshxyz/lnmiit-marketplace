import type { ListingCard } from "@lnm/shared";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Skeleton } from "@/skeleton";
import { cn } from "cn";
import { deliveryUrl } from "../lib/cloudinary";
import { formatPrice } from "../lib/priceFormat";

// Shared horizontal strip (UI-SPEC S2 item 3 / S3 item 6, DISC-06/07; restyled
// per 10-UI-SPEC §5 — the figures rule reaches the strips: the price line is
// Geist Mono tabular-nums at 14px/600, everything else frozen): a Label
// heading over a horizontally scrollable snap row of fixed w-40 compact cards —
// aspect-square image, price, title 14px one-line ellipsis with the
// full text in the title attr. Renders NOTHING at zero (no heading, no
// container) — hidden-at-zero IS the strips' zero state; 1 item is the same
// single card (nothing to scroll), 2+ scroll. Presentational only: items arrive
// fully formed (the recently-viewed store snapshot or the server-embedded
// moreFromSeller[]) — no fetching, no network call lives in this file.

/** The fields every strip item must carry — both the shared ListingCard feed
 * shape and the recently-viewed store snapshot satisfy this structurally. */
export type StripItem = Pick<
  ListingCard,
  "slug" | "title" | "price" | "coverPublicId"
>;

// Strip images reserve the fixed 160px box with a skeleton until the Cloudinary
// thumbnail resolves — layout never shifts (UI-SPEC loading row). An absent
// coverPublicId keeps the skeleton placeholder (unreachable by contract —
// listings enforce >= 1 image), never a broken img. MOTION-07 (20-04): the
// photo fades in at --motion-base once per load over the reserved box and the
// loaded detector consults img.complete && img.naturalWidth > 0 through a
// commit-phase callback ref IN ADDITION to onLoad — the buried-raster rule
// (the old onLoad-only detector was the latent cache-hit exposure; complete
// alone is insufficient — true for broken images too). The Skeleton sibling
// render timing follows the loaded flip.
function StripImage({ publicId }: { publicId: string | null }) {
  const src = publicId ? deliveryUrl(publicId, "strip") : null;
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const loaded = src !== null && loadedSrc === src;
  const consultStripCache = (img: HTMLImageElement | null) => {
    if (img && img.complete && img.naturalWidth > 0) {
      setLoadedSrc(src);
    }
  };
  return (
    <div className="relative aspect-square w-full overflow-hidden bg-muted">
      {src ? (
        <img
          key={src}
          ref={consultStripCache}
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onLoad={() => setLoadedSrc(src)}
          className={cn(
            "aspect-square w-full object-cover",
            "transition-[opacity] duration-(--motion-base) ease-(--ease-standard)",
            loaded ? "opacity-100" : "opacity-0",
          )}
        />
      ) : null}
      {!loaded && (
        <Skeleton
          className="absolute inset-0 rounded-none"
          aria-hidden="true"
        />
      )}
    </div>
  );
}

export function CompactCardStrip({
  heading,
  items,
}: {
  heading: string;
  items: StripItem[];
}) {
  if (items.length === 0) return null;
  const headingId = `strip-${heading.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h2 id={headingId} className="text-sm font-semibold">
        {heading}
      </h2>
      {/* Horizontal scroll row — same hidden-scrollbar treatment as the feed's
          chip row (no fake scrollbar chrome). snap-x + snap-start children. */}
      <div className="flex snap-x [scrollbar-width:none] gap-3 overflow-x-auto pb-1 [&::-webkit-scrollbar]:hidden">
        {items.map((item) => (
          <Link
            key={item.slug}
            to={`/listings/${item.slug}`}
            className="w-40 flex-none snap-start transition-[opacity] duration-(--motion-fast) ease-(--ease-standard) hover:opacity-90"
          >
            <StripImage publicId={item.coverPublicId} />
            <p className="mt-1 font-mono text-sm font-semibold tabular-nums">
              {formatPrice(item.price)}
            </p>
            <p className="truncate text-sm" title={item.title}>
              {item.title}
            </p>
          </Link>
        ))}
      </div>
    </section>
  );
}
