import {
  CATEGORY_LABELS,
  CONDITION_LABELS,
  listingDetailSchema,
  type ListingDetail,
  STATUS_LABELS,
  type ListingStatus,
} from "@lnm/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  BadgeCheck,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Flag,
  Heart,
  ImagePlus,
  Loader2,
  MessageCircle,
  Pencil,
  ShieldCheck,
  Tag,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { Dialog } from "@base-ui/react/dialog";
import { Alert, AlertDescription } from "@/alert";
import { Badge } from "@/badge";
import { Button } from "@/button";
import { Card, CardContent } from "@/card";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { Separator } from "@/separator";
import { Skeleton } from "@/skeleton";
import { useCreateRoom } from "../chats/chatsApi";
import { TakeDownConfirmDialog } from "../admin/ModerationDialogs";
import { apiFetch } from "../lib/apiFetch";
import { takedownListing } from "../lib/adminApi";
import { parseApiError } from "../lib/apiError";
import { batchLabel } from "../lib/batchLabel";
import { deliveryUrl } from "../lib/cloudinary";
import { formatPrice } from "../lib/priceFormat";
import { fetchOpenReportState, type ReportTargetType } from "../lib/reportsApi";
import { timeAgo } from "../lib/timeAgo";
import { useFavoriteSlugs, useFavoriteToggle } from "../lib/useFavorites";
import { useRecentlyViewed } from "../stores/recentlyViewed";
import { useSession } from "../stores/session";
import { CompactCardStrip } from "./compactCardStrip";
import { ConfirmDeleteDialog } from "./ConfirmDeleteDialog";
import { ReportDialog } from "../reports/ReportDialog";

// S3 listing detail (LIST-04/05, DISC-06/07): the anonymous-capable detail
// surface — gallery (main + 64px thumbs + n/m counter, no arrows/lightbox/
// zoom), facts block (status is SEMANTIC since 04-04 — the badge follows the
// real status), full description, seller card, owner-only transitions + Edit +
// Delete (delete shares ConfirmDeleteDialog), the server-embedded
// more-from-seller strip, and the client-side view recording. Single column
// max-w-lg -> two-column md+ (gallery left, facts right), 24px section gaps.
// Transport: useQuery ["listing", slug] over apiFetch (the same key the edit
// form's prefill reads — one cache entry); a 404 (missing/tombstoned only —
// non-AVAILABLE slugs serve the FULL page since 04-01, D-05) selects the
// no-longer-available state, every other failure is retryable.

// Copywriting Contract rows (binding). 10-05 state re-housing (10-UI-SPEC
// §Copywriting Contract + §4 States row): the PAGE-scope gone/error states
// split their copy into heading/body constants for the L2 EmptyState/ErrorState
// geometries (plan 10-02), while NETWORK_ERROR_COPY stays combined for the
// ROW-level Alert consumers (Alert = row/panel scope, ErrorState = page scope —
// the same split seam FeedPage established).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";
const NETWORK_ERROR_CAUSE = "Can't reach the marketplace";
const NETWORK_ERROR_NEXT_STEP = "Check your connection and try again.";
const GONE_HEADING = "This listing is no longer available";
const GONE_BODY = "It may have been deleted.";
// Transition-failure fallback (UI-SPEC conflict-alert row): used when the
// failure carries no parseable server message.
const TRANSITION_FALLBACK_COPY =
  "That didn't go through — the listing's status just changed.";

/** 404 vs other failures: the detail endpoint 404s missing/tombstoned slugs
 * (non-AVAILABLE slugs serve the full page since 04-01) — that exact status
 * picks the gone state. */
class DetailFetchError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "DetailFetchError";
    this.status = status;
  }
}

/** Failure carrying the HTTP status so onError can run the 409 self-correction
 * invalidation (roadmap criterion 2 — the race loser re-renders server truth). */
class TransitionError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "TransitionError";
    this.status = status;
  }
}

// The full legal edge set per status (D-03 table, UI-SPEC lifecycle detail
// column) — render order matters; an edge not in the table never renders.
const DETAIL_TRANSITIONS: Record<
  ListingStatus,
  Array<{
    label: string;
    busyLabel: string;
    Icon: LucideIcon;
    target: ListingStatus;
  }>
> = {
  AVAILABLE: [
    {
      label: "Mark as reserved",
      busyLabel: "Marking as reserved…",
      Icon: Tag,
      target: "RESERVED",
    },
    {
      label: "Mark as sold",
      busyLabel: "Marking as sold…",
      Icon: CircleCheck,
      target: "SOLD",
    },
  ],
  RESERVED: [
    {
      label: "Mark as sold",
      busyLabel: "Marking as sold…",
      Icon: CircleCheck,
      target: "SOLD",
    },
    {
      label: "Mark as available",
      busyLabel: "Marking as available…",
      Icon: Undo2,
      target: "AVAILABLE",
    },
  ],
  SOLD: [
    {
      label: "Mark as available",
      busyLabel: "Marking as available…",
      Icon: Undo2,
      target: "AVAILABLE",
    },
    {
      label: "Archive listing",
      busyLabel: "Archiving…",
      Icon: Archive,
      target: "ARCHIVED",
    },
  ],
  ARCHIVED: [
    {
      label: "Relist",
      busyLabel: "Relisting…",
      Icon: ArchiveRestore,
      target: "AVAILABLE",
    },
  ],
};

// First-load skeleton (UI-SPEC loading row): noticeboard split-dossier shape
// matching the loaded 12-column grid — never a spinner-only page.
function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-hidden="true">
      <div className="border-b border-border pb-3">
        <Skeleton className="h-5 w-28" />
      </div>
      <div className="grid grid-cols-1 gap-8 md:grid-cols-12 md:items-start">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[4rem_minmax(0,1fr)] md:col-span-7">
          <div className="sm:col-start-2 sm:row-start-1">
            <Skeleton className="aspect-square w-full rounded-xl" />
          </div>
          <div className="flex gap-2 sm:col-start-1 sm:row-start-1 sm:flex-col">
            <Skeleton className="size-16 rounded-lg" />
            <Skeleton className="size-16 rounded-lg" />
          </div>
        </div>
        <div className="flex flex-col gap-4 md:col-span-5">
          <Skeleton className="h-8 w-5/6" />
          <div className="flex gap-2">
            <Skeleton className="h-6 w-20 rounded-full" />
            <Skeleton className="h-6 w-16 rounded-full" />
            <Skeleton className="h-6 w-16 rounded-full" />
          </div>
          <div className="border-t border-border pt-4">
            <Skeleton className="h-9 w-1/3" />
          </div>
          <Skeleton className="h-10 w-full rounded-lg" />
          <Skeleton className="h-28 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}

// 404 (missing/tombstoned ONLY — non-AVAILABLE statuses render the FULL page
// below since 04-01, D-05/E12): the tombstoned listing is never rendered
// (T-03-17); the buyer gets the contract copy and a way back. 10-05: re-housed
// into the EmptyState geometry (10-UI-SPEC §4 States row) with the split GONE
// copy and the outline "Back to feed" CTA (the copy table's assignment).
function GoneState() {
  const navigate = useNavigate();
  return (
    <EmptyState
      heading={GONE_HEADING}
      body={GONE_BODY}
      action={
        <Button
          type="button"
          variant="outline"
          onClick={() => navigate("/browse")}
        >
          Back to feed
        </Button>
      }
    />
  );
}

// Non-404 fetch failure — 10-05: re-housed into the page-scope ErrorState
// (10-UI-SPEC §4 States row) with the split cause/next-step copy and the ONE
// "Try again" re-firing the query. The ROW-level Alert consumers below (the
// favorites snapshot, chat-CTA failure, and the mutation-failure alerts) keep
// the combined NETWORK_ERROR_COPY Alert treatment — Alert = row/panel scope.
function DetailError({ onRetry }: { onRetry: () => void }) {
  return (
    <ErrorState
      heading={NETWORK_ERROR_CAUSE}
      body={NETWORK_ERROR_NEXT_STEP}
      action={
        <Button type="button" onClick={onRetry}>
          Try again
        </Button>
      }
    />
  );
}

// Gallery (S3.1, backstop E4): ONE active-index state drives the main image AND
// the "n / m" counter, so a thumb tap can never desync them. Thumbs are buttons
// with accessible names "View image N"; the active thumb rings ring-primary.
// 10-05 (10-UI-SPEC §4 Gallery row): the counter rides mono tabular figures and
// the main image dims to opacity-60 for a SOLD listing (dimmed computed as
// data.status === "SOLD" at the DetailBody call site) — thumbs stay undimmed
// (navigation chrome).
function Gallery({
  images,
  title = "Listing",
  dimmed = false,
}: {
  images: ListingDetail["images"];
  title?: string;
  dimmed?: boolean;
}) {
  const ordered = useMemo(
    () => [...images].sort((a, b) => a.sortOrder - b.sortOrder),
    [images],
  );
  const [active, setActive] = useState(0);
  const [zoomOpen, setZoomOpen] = useState(false);
  const current = ordered[active];
  const hasMultiple = ordered.length > 1;
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-[4rem_minmax(0,1fr)] sm:items-start">
      <div className="flex min-w-0 flex-col gap-2.5 sm:col-start-2 sm:row-start-1">
        {current ? (
          <button
            type="button"
            aria-label="Enlarge image"
            onClick={() => setZoomOpen(true)}
            className="group relative block w-full overflow-hidden rounded-xl bg-card p-1.5 text-left ring-1 ring-foreground/10 transition-colors hover:ring-foreground/25"
          >
            <img
              key={current.publicId}
              src={deliveryUrl(current.publicId, "detail")}
              alt={`${title} - image ${active + 1} of ${ordered.length}`}
              fetchPriority="high"
              className={`aspect-square w-full rounded-md object-cover ${
                dimmed ? "opacity-60" : ""
              }`}
            />
            <span className="pointer-events-none absolute right-3.5 bottom-3.5 flex items-center gap-1 rounded-md bg-foreground px-2.5 py-1 text-xs font-medium text-background transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 sm:opacity-0">
              <ZoomIn className="size-3.5" aria-hidden="true" />
              Zoom
            </span>
          </button>
        ) : (
          // Defensive zero-image render — unreachable by contract (>= 1 image is
          // enforced client + server), never a broken img.
          <div className="flex aspect-square w-full items-center justify-center rounded-xl bg-muted text-muted-foreground ring-1 ring-foreground/10">
            <ImagePlus aria-hidden="true" />
          </div>
        )}
        <div className="flex items-center justify-end px-1">
          <p
            className="font-mono text-sm text-muted-foreground tabular-nums"
            aria-live="polite"
          >
            {active + 1} / {ordered.length}
          </p>
        </div>
      </div>

      <div className="-m-1 flex gap-2 overflow-x-auto p-1 pb-2 sm:col-start-1 sm:row-start-1 sm:m-0 sm:flex-col sm:overflow-visible sm:p-0">
        {ordered.map((image, index) => (
          <button
            key={image.publicId}
            type="button"
            aria-label={`View image ${index + 1}`}
            aria-pressed={index === active}
            onClick={() => setActive(index)}
            className={`size-16 flex-none overflow-hidden rounded-lg bg-card p-0.5 transition-[opacity] duration-(--motion-fast) ease-(--ease-standard) ${
              index === active
                ? "ring-2 ring-primary"
                : "opacity-75 ring-1 ring-foreground/10 hover:opacity-100"
            }`}
          >
            <img
              src={deliveryUrl(image.publicId, "strip")}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-full rounded-md object-cover"
            />
          </button>
        ))}
      </div>

      {zoomOpen && current && (
        <Dialog.Root open={zoomOpen} onOpenChange={setZoomOpen}>
          <Dialog.Portal>
            <Dialog.Backdrop className="fixed inset-0 z-50 bg-background/95 transition-none duration-(--motion-enter) ease-(--ease-standard) data-open:animate-in data-open:fade-in data-closed:animate-out data-closed:duration-(--motion-exit) data-closed:fade-out" />
            <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 flex max-h-[92dvh] max-w-[92vw] -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-3 rounded-xl bg-card p-4 text-card-foreground ring-1 ring-foreground/15 transition-none duration-(--motion-enter) ease-(--ease-standard) data-open:animate-in data-open:fade-in data-open:slide-in-from-bottom-2 data-closed:animate-out data-closed:duration-(--motion-exit) data-closed:fade-out data-closed:slide-out-to-bottom-2">
              <div className="flex w-full items-center justify-between gap-4">
                <Dialog.Title className="min-w-0 truncate font-heading text-base font-semibold text-foreground">
                  {title} ({active + 1} / {ordered.length})
                </Dialog.Title>
                <div className="flex shrink-0 items-center gap-1">
                  {hasMultiple && (
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-lg"
                        aria-label="Previous image"
                        onClick={() =>
                          setActive((prev) =>
                            prev === 0 ? ordered.length - 1 : prev - 1,
                          )
                        }
                      >
                        <ChevronLeft className="size-4" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-lg"
                        aria-label="Next image"
                        onClick={() =>
                          setActive((prev) =>
                            prev === ordered.length - 1 ? 0 : prev + 1,
                          )
                        }
                      >
                        <ChevronRight className="size-4" aria-hidden="true" />
                      </Button>
                    </>
                  )}
                  <Dialog.Close
                    render={
                      <Button
                        variant="ghost"
                        size="icon-lg"
                        aria-label="Close enlarged preview"
                      />
                    }
                  >
                    <X className="size-4" aria-hidden="true" />
                  </Dialog.Close>
                </div>
              </div>
              <img
                src={deliveryUrl(current.publicId, "detail")}
                alt={`${title} - enlarged image ${active + 1} of ${ordered.length}`}
                className="max-h-[78dvh] max-w-[88vw] rounded-lg object-contain"
              />
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      )}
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
function SellerCard({
  seller,
  footerAction,
}: {
  seller: ListingDetail["seller"];
  footerAction?: ReactNode;
}) {
  const name = seller.displayName ?? "Student";
  return (
    <Card>
      <CardContent className="flex items-center gap-3">
        <div
          className="flex size-10 flex-none items-center justify-center rounded-full bg-secondary text-sm font-semibold text-secondary-foreground"
          aria-hidden="true"
        >
          {initialsOf(name)}
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          {/* 10-05 seller trust moment (10-UI-SPEC §4 "Seller card — the trust
              moment" row; the 09 spec's sanctioned seller-trust moment): the
              Verified ink stamp rides BESIDE the name, rendered UNCONDITIONALLY
              — every seller is a verified LNMIIT member (the campus-gate
              platform guarantee, never an earned metric or a per-card stamp).
              Name classes and the E6/E5 rules below are frozen. */}
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-base font-semibold break-words">{name}</p>
            <Badge variant="stamp" className="text-primary badge-verified-glow">
              <BadgeCheck aria-hidden="true" />
              Verified
            </Badge>
          </div>
          <div className="flex flex-wrap gap-1">
            {seller.hostel && <Badge variant="outline">{seller.hostel}</Badge>}
            {seller.batch !== null && (
              <Badge variant="outline">{batchLabel(seller.batch)}</Badge>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            Member since {memberSinceLabel(seller.memberSince)}
          </p>
        </div>
      </CardContent>
      {/* D-05/S-report footer row (06-04): additive card anatomy — the
          avatar/name/badges/member-since rows above are untouched; the card's
          own flex-col gap separates the new right-aligned report row. */}
      {footerAction && (
        <CardContent className="flex justify-end border-t border-border pt-3">
          {footerAction}
        </CardContent>
      )}
    </Card>
  );
}

// The report trigger (D-05, 06-04): a ghost sm Button with an aria-hidden
// Flag icon and a fixed label — the target's identity lives in the
// surrounding surface, never in the button. While the viewer's open report on
// the target exists (the server-reported open-report query, D-08) the trigger
// renders muted + disabled with the fixed "Reported" label — re-armed from
// server truth when the report is actioned/dismissed, never an optimistic
// flip.
function ReportTrigger({
  label,
  reported,
  onClick,
}: {
  label: string;
  reported: boolean;
  onClick: () => void;
}) {
  if (reported) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled
        className="min-h-8 text-muted-foreground sm:min-h-7"
      >
        Reported
      </Button>
    );
  }
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="min-h-8 sm:min-h-7"
      onClick={onClick}
    >
      <Flag aria-hidden="true" />
      {label}
    </Button>
  );
}

// S3.1 semantic status badge (04-04): the hardcoded "Available" chip becomes
// status-driven. 10-05 restyle (10-UI-SPEC §Surface Contracts §4 + §Color
// semantic stamp ink set): every status rides the 10-01 stamp variant — the
// semantic ink set with NO legibility backdrop (detail stamps ride on paper):
// AVAILABLE success ink, RESERVED warning ink, ARCHIVED muted ink, SOLD the
// max-contrast neutral fill. Destructive never enters a stamp. Label from the
// shared map — never client-invented.
function StatusBadge({ status }: { status: ListingStatus }) {
  if (status === "SOLD") {
    return (
      <Badge
        variant="stamp"
        className="border-transparent bg-foreground text-background"
      >
        {STATUS_LABELS[status]}
      </Badge>
    );
  }
  if (status === "RESERVED") {
    return (
      <Badge variant="stamp" className="text-warning">
        {STATUS_LABELS[status]}
      </Badge>
    );
  }
  if (status === "ARCHIVED") {
    return (
      <Badge variant="stamp" className="text-muted-foreground">
        {STATUS_LABELS[status]}
      </Badge>
    );
  }
  return (
    <Badge variant="stamp" className="text-success">
      {STATUS_LABELS[status]}
    </Badge>
  );
}

// The loaded detail body — facts, description, seller card, owner actions
// (transitions + edit + delete) with the delete confirm, and the
// more-from-seller strip. Failures keep the listing rendered and mount the
// destructive alert (never optimistic removal or status flips).
function DetailBody({ data }: { data: ListingDetail }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const status = useSession((s) => s.status);
  const sessionUser = useSession((s) => s.user);
  const [confirmOpen, setConfirmOpen] = useState(false);
  // D-03 (06-05): the admin Take-down block's mount-per-open dialog state —
  // the SAME shared confirm dialog the queue uses (one takedown UX).
  const [takeDownOpen, setTakeDownOpen] = useState(false);

  // D-07 Save control (S3.2, 04-05): the shared favorites hooks — the ids
  // snapshot carries the saved state, the shared toggle mutation is the phase's
  // only optimistic surface. Anonymous detail is valid (no RequireAuth), so the
  // page routes taps itself: authenticated -> mutate; needs-profile ->
  // /auth/profile; anonymous -> /auth (Phase 3 D-03 rule).
  const favoriteSlugs = useFavoriteSlugs();
  const favoriteToggle = useFavoriteToggle();
  const saved = (favoriteSlugs.data ?? []).includes(data.slug);
  const saveDisabled =
    favoriteToggle.isPending ||
    favoriteSlugs.isLoading ||
    favoriteSlugs.isError;

  function toggleSave() {
    if (status === "authenticated") {
      favoriteToggle.reset();
      favoriteToggle.mutate({ slug: data.slug, saved });
    } else if (status === "needs-profile") {
      navigate("/auth/profile");
    } else {
      navigate("/auth");
    }
  }

  // Server-truth invalidation set (T-04-07): every surface that renders status
  // re-fetches — the page itself, the seller hub, saved page, and the feed.
  function invalidateStatusSurfaces(): void {
    void queryClient.invalidateQueries({ queryKey: ["listing", data.slug] });
    void queryClient.invalidateQueries({ queryKey: ["my-listings"] });
    void queryClient.invalidateQueries({ queryKey: ["favorites"] });
    void queryClient.invalidateQueries({ queryKey: ["listings"] });
  }

  // D-09/S3 amendment (05-04): the ONE buyer Chat CTA. Visibility (all must
  // hold): NOT the owner, AND (the listing is AVAILABLE OR the viewer already
  // holds a room on it — viewerRoomId, D-04's UI consequence: a buyer with
  // history on a now-RESERVED item keeps their way in; a roomless viewer on a
  // SOLD item gets no dead click). The session clause resolves at TAP time
  // (the RequireAuth target rule from 04-05): an authenticated tap
  // start-or-returns into the viewer's ONE room per listing (the server
  // returns the SAME room id for an existing room — never a duplicate); a
  // visitor tap follows 03 D-03 (/auth); a needs-profile tap /auth/profile.
  // No loading state of its own — the CTA renders with the page (never on the
  // skeleton, never in the error state); a failed POST surfaces the server
  // message in the page-level alert slot and the tap stays retryable.
  const createRoom = useCreateRoom();
  const ctaVisible =
    !data.isOwner &&
    (data.status === "AVAILABLE" || data.viewerRoomId !== null);

  async function startChat() {
    if (status === "authenticated") {
      createRoom.reset();
      try {
        const roomId = await createRoom.mutateAsync({ listingId: data.id });
        navigate(`/chats/${roomId}`);
      } catch {
        // The page-level alert below renders the failure verbatim; the CTA
        // stays enabled so the tap retries.
      }
    } else if (status === "needs-profile") {
      navigate("/auth/profile");
    } else {
      navigate("/auth");
    }
  }

  // D-08 "Reported" state (06-04): per-target open-report queries — the
  // server-reported truth from the 06-01 GET /api/reports/state read, enabled
  // only for authenticated sessions (anonymous never fetches). Reporting the
  // listing and its seller are independent targets (per-target keys). A
  // failed state read degrades silently to the non-reported trigger — a
  // duplicate submit re-dedupes server-side (the idempotent 200 ack).
  const authenticated = status === "authenticated";
  const listingReport = useQuery({
    queryKey: ["reports", "state", "LISTING", data.id],
    enabled: authenticated,
    queryFn: () => fetchOpenReportState("LISTING", data.id),
  });
  const sellerReport = useQuery({
    queryKey: ["reports", "state", "USER", data.seller.id],
    enabled: authenticated,
    queryFn: () => fetchOpenReportState("USER", data.seller.id),
  });
  const listingReported = listingReport.data?.open ?? false;
  const sellerReported = sellerReport.data?.open ?? false;

  // D-07 members-only (06-04): the triggers RENDER for visitors — the tap
  // redirects (the 03-03 visitor-chrome pattern; the RequireAuth target rule
  // at tap time, the Chat CTA's branch shape). No dialog ever opens for an
  // anonymous session. Mount-per-open: the state carries the tapped target;
  // closing flips it null (a failed attempt never seeds the next open).
  const location = useLocation();
  const [reportDialog, setReportDialog] = useState<{
    targetType: ReportTargetType;
    targetId: string;
    title: string;
  } | null>(null);

  function openReport(
    targetType: ReportTargetType,
    targetId: string,
    title: string,
  ) {
    if (status === "authenticated") {
      setReportDialog({ targetType, targetId, title });
    } else if (status === "needs-profile") {
      navigate("/auth/profile");
    } else {
      navigate("/auth", { state: { from: location.pathname } });
    }
  }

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
      navigate("/browse");
    },
    onError: () => {
      // Keep the listing rendered; the alert below names the failure.
      setConfirmOpen(false);
    },
  });

  // D-03 direct action (06-05): admins take down ANY listing they spot from
  // its detail page — no report required (a scam nobody reported does not
  // wait for one). The SAME confirm dialog + mutation the queue rows use.
  // Server-truth posture: on settle the ["listing", slug] invalidation
  // refetches — a successful takedown 404s there and the established
  // no-longer-available state renders, which IS the success feedback on this
  // surface (never an optimistic flip). A failure keeps the dialog open with
  // the server message inside (or the page alert slot once closed).
  const isAdmin = sessionUser?.role === "ADMIN";
  const takedownMutation = useMutation({
    mutationFn: async () => {
      await takedownListing(data.id);
    },
    onSuccess: () => {
      setTakeDownOpen(false);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["listing", data.slug] });
      void queryClient.invalidateQueries({ queryKey: ["listings"] });
    },
  });

  // Status transition (LIST-05, 04-01 PATCH /:slug/status): server-truth
  // re-render only — NEVER an optimistic status flip (stamps are
  // trust-bearing, T-04-07). While pending EVERY transition button disables
  // (double-submit impossible) and the pending one shows Loader2 + its busy
  // label.
  const transitionMutation = useMutation({
    mutationFn: async (target: ListingStatus) => {
      const res = await apiFetch(`/api/listings/${data.slug}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target }),
      });
      if (!res.ok) {
        throw new TransitionError(
          res.status,
          parseApiError(res.status, await res.text())?.message ??
            TRANSITION_FALLBACK_COPY,
        );
      }
      return true;
    },
    onSuccess: () => {
      invalidateStatusSurfaces();
    },
    onError: (error) => {
      // 409 self-correction (roadmap criterion 2): the loser additionally
      // invalidates so the badge/buttons/stamp re-render the CURRENT status.
      if (error instanceof TransitionError && error.status === 409) {
        invalidateStatusSurfaces();
      }
    },
  });

  const edited = data.updatedAt !== data.createdAt;
  const reportListingTrigger = (
    <ReportTrigger
      label="Report listing"
      reported={listingReported}
      onClick={() => openReport("LISTING", data.id, "Report listing")}
    />
  );

  return (
    <main className="listing-dossier mx-auto w-full max-w-6xl px-4 pt-6 pb-16 sm:px-6 sm:pt-8 sm:pb-20">
      <div className="flex flex-col gap-6">
        <nav
          aria-label="Breadcrumb"
          className="flex items-center justify-between border-b border-border pb-3"
        >
          <Link
            to="/browse"
            className="inline-flex w-fit items-center gap-1.5 rounded-sm py-1 text-sm font-medium text-muted-foreground transition-colors duration-(--motion-fast) ease-(--ease-standard) hover:text-foreground"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            All listings
          </Link>
        </nav>

        {deleteMutation.isError && (
          <Alert variant="destructive">
            <AlertDescription>
              {deleteMutation.error instanceof Error
                ? deleteMutation.error.message
                : NETWORK_ERROR_COPY}
            </AlertDescription>
          </Alert>
        )}

        {/* Chat CTA failure (05-04): the create-or-return POST's server
            message verbatim via parseApiError (a 409 names the conflict — own
            listing / non-AVAILABLE). The CTA stays enabled; the tap retries. */}
        {createRoom.isError && (
          <Alert variant="destructive">
            <AlertDescription>
              {createRoom.error instanceof Error
                ? createRoom.error.message
                : NETWORK_ERROR_COPY}
            </AlertDescription>
          </Alert>
        )}

        {/* Favorites-snapshot failure (E3, 04-05): page-level destructive Alert
            + Try again re-firing the favorites query; the Save control stays
            disabled in the "Save listing" state. Owners see no Save control and
            no alert. */}
        {favoriteSlugs.isError && !data.isOwner && (
          <Alert variant="destructive">
            <AlertDescription className="flex items-center justify-between gap-3">
              <span>{NETWORK_ERROR_COPY}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => void favoriteSlugs.refetch()}
              >
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        )}

        <div className="grid grid-cols-1 gap-8 md:grid-cols-12 md:items-start">
          <div className="min-w-0 md:col-span-7 md:row-start-1">
            {/* key=slug (WR-01): a cached navigation via "More from this seller"
                re-renders this component with a different listing — without the
                key the stale active index points past the new image list and
                renders the placeholder + an impossible "n / m" counter. */}
            <Gallery
              key={data.slug}
              images={data.images}
              title={data.title}
              dimmed={data.status === "SOLD"}
            />
          </div>

          {/* Right dossier rail (15-split-studio): sticky purchase, trust,
              safety, and owner/admin control column paired against the gallery
              + description column on md+; keeps Chat before Description in DOM
              order without empty trailing grid rows. */}
          <div className="flex min-w-0 flex-col gap-5 md:sticky md:top-20 md:col-span-5 md:col-start-8 md:row-span-2 md:row-start-1">
            {/* Facts block (S3.2): item headline first, status + classification
                badges underneath, tabular price + Save control, and quiet
                posted/edited/negotiable line separated cleanly by hairlines. */}
            <div className="flex flex-col gap-3">
              <h1
                className="font-heading text-2xl leading-[1.15] font-semibold tracking-tight break-words sm:text-[1.75rem]"
                title={data.title}
              >
                {data.title}
              </h1>
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusBadge status={data.status} />
                <Badge variant="outline">
                  {CONDITION_LABELS[data.condition]}
                </Badge>
                <Badge variant="outline">
                  {CATEGORY_LABELS[data.category]}
                </Badge>
                <Badge variant="secondary">{data.hostel}</Badge>
              </div>
            </div>

            <div className="flex flex-col gap-2 border-t border-border pt-4">
              <div className="flex items-center justify-between gap-3">
                <p className="font-mono text-[28px] leading-[1.15] font-semibold tabular-nums">
                  {formatPrice(data.price)}
                </p>
                {/* D-07 Save control (S3.2, 04-05): outline sm Button beside the
                    price, HIDDEN for the owner (own listings cannot be favorited).
                    "Save listing" (stroke heart) / "Saved" (accent-filled heart —
                    a state indicator, not an action label); NO busy label swap —
                    the optimistic state IS the feedback (E3/E14). */}
                {!data.isOwner && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-8 shrink-0 sm:min-h-7"
                    disabled={saveDisabled}
                    onClick={toggleSave}
                  >
                    <Heart
                      aria-hidden="true"
                      className={
                        saved ? "fill-primary text-primary" : undefined
                      }
                    />
                    {saved ? "Saved" : "Save listing"}
                  </Button>
                )}
              </div>
              {/* 10-05 (10-UI-SPEC §Copywriting Contract meta row + UI-02):
                  "Negotiable" left the chips row — quiet text on the muted
                  posted line (posted + edited + negotiable composed). */}
              <p className="flex flex-wrap items-baseline gap-x-2 text-sm text-muted-foreground">
                <span>
                  posted {timeAgo(data.createdAt)}
                  {edited ? " · edited" : ""}
                </span>
                {data.negotiable && <span>· Negotiable</span>}
              </p>
            </div>

            {/* D-09/S3 amendment (05-04) + D-05/S-report (06-04): the ONE buyer
                action row — the Chat CTA (when its visibility rule holds) then
                the "Report listing" trigger, directly after the facts block,
                before Description. Hidden entirely for the owner (an owner has
                Delete, not a self-report). The fixed label is "Chat"
                (MessageCircle aria-hidden) / "Report listing" (Flag
                aria-hidden) — no interpolation; identities live in the surfaces.
                Visitors see the triggers; the tap redirects (D-07). */}
            {!data.isOwner && (
              <div className="flex flex-wrap items-center gap-2.5">
                {ctaVisible && (
                  <Button
                    type="button"
                    variant="default"
                    size="default"
                    className="min-h-10 flex-1"
                    disabled={createRoom.isPending}
                    aria-busy={createRoom.isPending || undefined}
                    onClick={() => void startChat()}
                  >
                    {createRoom.isPending ? (
                      <Loader2 aria-hidden="true" className="animate-spin" />
                    ) : (
                      <MessageCircle aria-hidden="true" />
                    )}
                    Chat
                  </Button>
                )}
                {reportListingTrigger}
              </div>
            )}

            {/* D-05/S-report (06-04): the "Report seller" trigger rides a new
                right-aligned footer row inside the seller card (additive anatomy),
                hidden for the owner — target = the 06-03 widened seller.id. */}
            <SellerCard
              seller={data.seller}
              footerAction={
                !data.isOwner ? (
                  <ReportTrigger
                    label="Report seller"
                    reported={sellerReported}
                    onClick={() =>
                      openReport("USER", data.seller.id, "Report seller")
                    }
                  />
                ) : undefined
              }
            />

            {/* D-15/S3 (06-04): the Safety link anchors the risk moment — the
                meetup context directly under the seller card, before the
                owner/admin separator region. Muted 14px inline link with the
                decorative ShieldCheck; renders for everyone (anonymous, member,
                admin, owner — /safety is public) once the fetched page is
                present, never on the skeleton. */}
            <div className="flex flex-col gap-2">
              <div className="flex items-start gap-2.5 rounded-xl bg-secondary/45 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
                <ShieldCheck
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-primary"
                />
                <span>
                  Campus handover only: inspect gear in person before paying.
                </span>
              </div>
              <Link
                to="/safety"
                className="inline-flex w-fit items-center rounded-sm py-1 text-sm font-medium text-muted-foreground transition-colors duration-(--motion-fast) ease-(--ease-standard) hover:text-foreground"
              >
                Safety tips
              </Link>
            </div>

            {/* D-03/S-admin direct action (06-05): the admin Take-down block —
                rendered when the viewer is admin AND not the owner (a sibling
                condition alongside isOwner; the two are mutually exclusive by
                construction — an admin-owner has Delete). Its own Separator in
                the visual slot of the owner-actions block, which it never
                competes with. One destructive button opening the SAME Take-down
                confirm dialog the queue uses; report triggers stay visible to
                admins above (they are members — no special-casing). */}
            {isAdmin && !data.isOwner && (
              <>
                <Separator />
                {/* Page-level slot for a failure whose dialog was closed (the
                    in-dialog alert carries it while open — never both). */}
                {takedownMutation.isError && !takeDownOpen && (
                  <Alert variant="destructive">
                    <AlertDescription>
                      {takedownMutation.error instanceof Error
                        ? takedownMutation.error.message
                        : NETWORK_ERROR_COPY}
                    </AlertDescription>
                  </Alert>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={takedownMutation.isPending}
                    onClick={() => {
                      takedownMutation.reset();
                      setTakeDownOpen(true);
                    }}
                  >
                    {takedownMutation.isPending
                      ? "Taking down…"
                      : "Take down listing"}
                  </Button>
                </div>
              </>
            )}

            {/* Owner actions (S3.5/D-01): only the seller sees them, after a
                Separator. The block LEADS with the transition buttons (the full
                legal edge set per the lifecycle table — illegal edges never
                render), then Edit (hidden when SOLD, D-04), then Delete. The
                buyer Chat CTA lives above the Description (05-04's S3 amendment)
                — owners never see it (D-09). Non-AVAILABLE payloads render this
                whole page normally (D-05/E12). */}
            {data.isOwner && (
              <>
                <Separator />
                {/* Transition-failure alert (E5/E10/E11): mounted ABOVE the owner
                    actions — the server message verbatim via parseApiError, the
                    fixed fallback when none; a 409 additionally invalidated in
                    onError so the badge/buttons re-render server truth. The
                    listing is never optimistically flipped. */}
                {transitionMutation.isError && (
                  <Alert variant="destructive">
                    <AlertDescription>
                      {transitionMutation.error instanceof Error
                        ? transitionMutation.error.message
                        : TRANSITION_FALLBACK_COPY}
                    </AlertDescription>
                  </Alert>
                )}
                <div className="flex flex-wrap gap-2">
                  {DETAIL_TRANSITIONS[data.status].map((action) => {
                    const pending =
                      transitionMutation.isPending &&
                      transitionMutation.variables === action.target;
                    return (
                      <Button
                        key={action.target}
                        type="button"
                        variant="outline"
                        disabled={transitionMutation.isPending}
                        aria-busy={pending || undefined}
                        onClick={() => {
                          transitionMutation.reset();
                          transitionMutation.mutate(action.target);
                        }}
                      >
                        {pending ? (
                          <Loader2
                            aria-hidden="true"
                            className="animate-spin"
                          />
                        ) : (
                          <action.Icon aria-hidden="true" />
                        )}
                        {pending ? action.busyLabel : action.label}
                      </Button>
                    );
                  })}
                  {/* D-04: Edit hidden when SOLD — the server rejects edits after
                      SOLD; the UI never offers the dead click. */}
                  {data.status !== "SOLD" && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => navigate(`/listings/${data.slug}/edit`)}
                    >
                      <Pencil aria-hidden="true" />
                      Edit listing
                    </Button>
                  )}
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
          </div>

          {/* Description (S3.3): full text, preserved newlines, no clamp,
              aligned beneath the gallery on md+. */}
          <section className="flex min-w-0 flex-col gap-3 border-t border-border pt-6 md:col-span-7 md:row-start-2">
            <h2 className="font-heading text-lg font-semibold text-foreground">
              Description
            </h2>
            <p className="max-w-[65ch] text-base leading-relaxed break-words whitespace-pre-wrap text-foreground">
              {data.description}
            </p>
          </section>
        </div>

        {/* More from this seller (DISC-06): the server embeds up to 6 other
            AVAILABLE listings; the strip and its top rule hide at zero. */}
        {data.moreFromSeller.length > 0 && (
          <div className="border-t border-border pt-8">
            <CompactCardStrip
              heading="More from this seller"
              items={data.moreFromSeller}
            />
          </div>
        )}
      </div>

      <ConfirmDeleteDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        listingTitle={data.title}
        busy={deleteMutation.isPending}
        onConfirm={() => deleteMutation.mutate()}
      />

      {/* D-03 (06-05): the admin Take-down confirm — mount-per-open, the
          ModerationDialogs composition the queue shares; failures keep it
          open with the destructive alert inside. */}
      {takeDownOpen && (
        <TakeDownConfirmDialog
          open
          onOpenChange={(next) => {
            if (!next) setTakeDownOpen(false);
          }}
          listingTitle={data.title}
          busy={takedownMutation.isPending}
          error={
            takedownMutation.isError
              ? takedownMutation.error instanceof Error
                ? takedownMutation.error.message
                : NETWORK_ERROR_COPY
              : null
          }
          onConfirm={() => takedownMutation.mutate()}
        />
      )}

      {/* Mount-per-open (06-04): the ONE shared report dialog behind both
          detail triggers — the dialog owns the submit mutation and its
          settle-time invalidation of the exact ["reports","state",…] key, so
          the owning trigger re-renders its Reported state from server truth. */}
      {reportDialog && (
        <ReportDialog
          open
          onOpenChange={(next) => {
            if (!next) setReportDialog(null);
          }}
          targetType={reportDialog.targetType}
          targetId={reportDialog.targetId}
          title={reportDialog.title}
        />
      )}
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
      <main className="listing-dossier mx-auto w-full max-w-6xl px-4 pt-6 pb-16 sm:px-6 sm:pt-8 sm:pb-20">
        <DetailSkeleton />
      </main>
    );
  }
  if (detail.isError) {
    return (
      <main className="listing-dossier mx-auto w-full max-w-6xl px-4 pt-6 pb-16 sm:px-6 sm:pt-8 sm:pb-20">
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
