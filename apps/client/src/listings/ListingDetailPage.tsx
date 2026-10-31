import {
  CATEGORY_LABELS,
  CONDITION_LABELS,
  listingDetailSchema,
  type ListingDetail,
} from "@lnm/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ImagePlus, Pencil, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Alert, AlertDescription } from "@/alert";
import { Badge } from "@/badge";
import { Button } from "@/button";
import { Card, CardContent } from "@/card";
import { Label } from "@/label";
import { Separator } from "@/separator";
import { Skeleton } from "@/skeleton";
import { apiFetch } from "../lib/apiFetch";
import { parseApiError } from "../lib/apiError";
import { batchLabel } from "../lib/batchLabel";
import { deliveryUrl } from "../lib/cloudinary";
import { formatPrice } from "../lib/priceFormat";
import { timeAgo } from "../lib/timeAgo";
import { useRecentlyViewed } from "../stores/recentlyViewed";
import { CompactCardStrip } from "./compactCardStrip";
import { ConfirmDeleteDialog } from "./ConfirmDeleteDialog";

// S3 listing detail (LIST-04, DISC-06/07): the anonymous-capable detail surface —
// gallery (main + 64px thumbs + n/m counter, no arrows/lightbox/zoom), facts
// block, full description, seller card, owner-only Edit/Delete (delete shares
// ConfirmDeleteDialog), the server-embedded more-from-seller strip, and the
// client-side view recording. Single column max-w-lg -> two-column md+ (gallery
// left, facts right), 24px section gaps. Transport: useQuery ["listing", slug]
// over apiFetch (the same key the edit form's prefill reads — one cache entry);
// a 404 (missing/tombstoned/non-AVAILABLE all answer the same status, T-03-17)
// selects the no-longer-available state, every other failure is retryable.

// Copywriting Contract rows (binding).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";
const GONE_COPY =
  "This listing is no longer available. It may have been deleted.";

/** 404 vs other failures: the detail endpoint 404s missing/tombstoned/
 * non-AVAILABLE slugs alike — that exact status picks the gone state. */
class DetailFetchError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "DetailFetchError";
    this.status = status;
  }
}

// First-load skeleton (UI-SPEC loading row): a gallery-sized square + 3 text
// bars matching the facts layout — never a spinner-only page.
function DetailSkeleton() {
  return (
    <div
      className="flex flex-col gap-6 md:flex-row md:items-start"
      aria-hidden="true"
    >
      <Skeleton className="aspect-square w-full rounded-xl md:w-1/2" />
      <div className="flex flex-1 flex-col gap-3">
        <Skeleton className="h-8 w-1/3" />
        <Skeleton className="h-5 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    </div>
  );
}

// 404 (missing/tombstoned/non-AVAILABLE) — the tombstoned listing is never
// rendered (T-03-17); the buyer gets the contract copy and a way back.
function GoneState() {
  const navigate = useNavigate();
  return (
    <div className="flex flex-col items-center gap-3 py-16 text-center">
      <p className="max-w-sm">{GONE_COPY}</p>
      <Button type="button" variant="outline" onClick={() => navigate("/")}>
        Back to feed
      </Button>
    </div>
  );
}

// Non-404 fetch failure — destructive Alert + "Try again" re-firing the query.
function DetailError({ onRetry }: { onRetry: () => void }) {
  return (
    <Alert variant="destructive">
      <AlertDescription className="flex items-center justify-between gap-3">
        <span>{NETWORK_ERROR_COPY}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0"
          onClick={onRetry}
        >
          Try again
        </Button>
      </AlertDescription>
    </Alert>
  );
}

// Gallery (S3.1, backstop E4): ONE active-index state drives the main image AND
// the "n / m" counter, so a thumb tap can never desync them. Thumbs are buttons
// with accessible names "View image N"; the active thumb rings ring-primary.
function Gallery({ images }: { images: ListingDetail["images"] }) {
  const ordered = [...images].sort((a, b) => a.sortOrder - b.sortOrder);
  const [active, setActive] = useState(0);
  const current = ordered[active];
  return (
    <div className="flex flex-col gap-2">
      {current ? (
        <img
          key={current.publicId}
          src={deliveryUrl(current.publicId, "detail")}
          alt=""
          className="aspect-square w-full rounded-xl object-cover"
        />
      ) : (
        // Defensive zero-image render — unreachable by contract (>= 1 image is
        // enforced client + server), never a broken img.
        <div className="bg-muted text-muted-foreground flex aspect-square w-full items-center justify-center rounded-xl">
          <ImagePlus aria-hidden="true" />
        </div>
      )}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {ordered.map((image, index) => (
          <button
            key={image.publicId}
            type="button"
            aria-label={`View image ${index + 1}`}
            aria-pressed={index === active}
            onClick={() => setActive(index)}
            className={`focus-visible:ring-ring/50 size-16 flex-none overflow-hidden rounded-lg outline-none focus-visible:ring-3 ${
              index === active ? "ring-primary ring-2" : ""
            }`}
          >
            <img
              src={deliveryUrl(image.publicId, "strip")}
              alt=""
              className="size-16 object-cover"
            />
          </button>
        ))}
      </div>
      <p className="text-muted-foreground text-sm" aria-live="polite">
        {active + 1} / {ordered.length}
      </p>
    </div>
  );
}

// "Member since {MMM YYYY}" — en-IN short month + year of the seller's row
// creation (the server's memberSince projection).
function memberSinceLabel(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    month: "short",
    year: "numeric",
  }).format(new Date(iso));
}

/** Initials for the avatar circle — first letters of the first two words. */
function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const first = words[0]?.charAt(0) ?? "";
  const last =
    words.length > 1 ? (words[words.length - 1]?.charAt(0) ?? "") : "";
  return `${first}${last}`.toUpperCase();
}

// Seller card (S3.4, E6 partial rule): any null badge field (hostel/batch) is
// OMITTED entirely — no placeholder chip. The display name falls back when the
// 03-05 wire contract allows a null (profile-incomplete seller — see the
// listingDetailSchema comment): the payload carries no email, so the fallback
// is the generic campus identity, and the card still renders a valid name +
// initials (E5: break-words keeps a 40-char name inside the card).
function SellerCard({ seller }: { seller: ListingDetail["seller"] }) {
  const name = seller.displayName ?? "Student";
  return (
    <Card>
      <CardContent className="flex items-center gap-3">
        <div
          className="bg-secondary text-secondary-foreground flex size-10 flex-none items-center justify-center rounded-full text-sm font-semibold"
          aria-hidden="true"
        >
          {initialsOf(name)}
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-base font-semibold break-words">{name}</p>
          <div className="flex flex-wrap gap-1">
            {seller.hostel && <Badge variant="outline">{seller.hostel}</Badge>}
            {seller.batch !== null && (
              <Badge variant="outline">{batchLabel(seller.batch)}</Badge>
            )}
          </div>
          <p className="text-muted-foreground text-sm">
            Member since {memberSinceLabel(seller.memberSince)}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

// The loaded detail body — facts, description, seller card, owner actions with
// the delete confirm, and the more-from-seller strip. Delete failure keeps the
// listing rendered and mounts the destructive alert (never optimistic removal).
function DetailBody({ data }: { data: ListingDetail }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [confirmOpen, setConfirmOpen] = useState(false);

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const res = await apiFetch(`/api/listings/${data.slug}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        throw new Error(
          parseApiError(res.status, await res.text())?.message ??
            NETWORK_ERROR_COPY,
        );
      }
      return true;
    },
    onSuccess: () => {
      // The feed, my-listings hub, and any sibling queries drop the deleted row.
      void queryClient.invalidateQueries({ queryKey: ["listings"] });
      void queryClient.invalidateQueries({ queryKey: ["my-listings"] });
      navigate("/");
    },
    onError: () => {
      // Keep the listing rendered; the alert below names the failure.
      setConfirmOpen(false);
    },
  });

  const edited = data.updatedAt !== data.createdAt;

  return (
    <main className="mx-auto w-full max-w-lg px-4 py-6 md:max-w-4xl">
      <div className="flex flex-col gap-6">
        {deleteMutation.isError && (
          <Alert variant="destructive">
            <AlertDescription>
              {deleteMutation.error instanceof Error
                ? deleteMutation.error.message
                : NETWORK_ERROR_COPY}
            </AlertDescription>
          </Alert>
        )}

        <div className="flex flex-col gap-6 md:flex-row md:items-start">
          <div className="md:w-1/2">
            {/* key=slug (WR-01): a cached navigation via "More from this seller"
                re-renders this component with a different listing — without the
                key the stale active index points past the new image list and
                renders the placeholder + an impossible "n / m" counter. */}
            <Gallery key={data.slug} images={data.images} />
          </div>
          {/* Facts block (S3.2): Display price (accent NEVER on prices), two-line
              max title, status + attribute chips, posted/edited line. */}
          <div className="flex flex-1 flex-col gap-2">
            <p className="text-[28px] leading-[1.2] font-semibold">
              {formatPrice(data.price)}
            </p>
            <h1
              className="font-heading line-clamp-2 text-xl leading-tight font-semibold"
              title={data.title}
            >
              {data.title}
            </h1>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="secondary">Available</Badge>
              <Badge variant="outline">
                {CONDITION_LABELS[data.condition]}
              </Badge>
              {data.negotiable && <Badge variant="secondary">Negotiable</Badge>}
              <Badge variant="outline">{CATEGORY_LABELS[data.category]}</Badge>
              <Badge variant="secondary">{data.hostel}</Badge>
            </div>
            <p className="text-muted-foreground text-sm">
              posted {timeAgo(data.createdAt)}
              {edited ? " · edited" : ""}
            </p>
          </div>
        </div>

        {/* Description (S3.3): full text, preserved newlines, no clamp. */}
        <section className="flex flex-col gap-2">
          <Label className="font-semibold">Description</Label>
          <p className="text-base break-words whitespace-pre-wrap">
            {data.description}
          </p>
        </section>

        <SellerCard seller={data.seller} />

        {/* Owner actions (S3.5): only the seller sees them, after a Separator.
            NO buyer CTA exists — chat lands in Phase 5 (no dead UI). */}
        {data.isOwner && (
          <>
            <Separator />
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => navigate(`/listings/${data.slug}/edit`)}
              >
                <Pencil aria-hidden="true" />
                Edit listing
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={() => {
                  deleteMutation.reset();
                  setConfirmOpen(true);
                }}
              >
                <Trash2 aria-hidden="true" />
                Delete listing
              </Button>
            </div>
          </>
        )}

        {/* More from this seller (DISC-06): the server embeds up to 6 other
            AVAILABLE listings; the strip is hidden entirely at zero. */}
        <CompactCardStrip
          heading="More from this seller"
          items={data.moreFromSeller}
        />
      </div>

      <ConfirmDeleteDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        listingTitle={data.title}
        busy={deleteMutation.isPending}
        onConfirm={() => deleteMutation.mutate()}
      />
    </main>
  );
}

export function ListingDetailPage() {
  const params = useParams();
  const slug = params.slug ?? "";

  const detail = useQuery({
    queryKey: ["listing", slug],
    queryFn: async () => {
      const res = await apiFetch(`/api/listings/${slug}`);
      if (!res.ok) {
        throw new DetailFetchError(
          res.status,
          parseApiError(res.status, await res.text())?.message ??
            NETWORK_ERROR_COPY,
        );
      }
      return listingDetailSchema.parse(await res.json());
    },
  });

  // DISC-07 view recording (client-only): one recordView per successful mount —
  // the ref is keyed on slug, so a StrictMode double-invoke of the SAME mount is
  // suppressed while navigating to another listing still records. Only a loaded
  // detail is recorded; 404s and failures never touch the store.
  const recordedFor = useRef<string | null>(null);
  useEffect(() => {
    const data = detail.data;
    if (!data || recordedFor.current === slug) return;
    recordedFor.current = slug;
    useRecentlyViewed.getState().recordView({
      slug: data.slug,
      title: data.title,
      price: data.price,
      hostel: data.hostel,
      condition: data.condition,
      coverPublicId: data.coverPublicId,
    });
  }, [detail.data, slug]);

  if (detail.isPending) {
    return (
      <main className="mx-auto w-full max-w-lg px-4 py-6 md:max-w-4xl">
        <DetailSkeleton />
      </main>
    );
  }
  if (detail.isError) {
    return (
      <main className="mx-auto w-full max-w-lg px-4 py-6 md:max-w-4xl">
        {detail.error instanceof DetailFetchError &&
        detail.error.status === 404 ? (
          <GoneState />
        ) : (
          <DetailError onRetry={() => void detail.refetch()} />
        )}
      </main>
    );
  }
  return <DetailBody data={detail.data} />;
}
