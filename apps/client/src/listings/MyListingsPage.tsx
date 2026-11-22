import { feedResponseSchema, type ListingStatus } from "@lnm/shared";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Archive,
  ArchiveRestore,
  CircleCheck,
  Loader2,
  Pencil,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Alert, AlertDescription } from "@/alert";
import { Button } from "@/button";
import { Card, CardContent } from "@/card";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageHeader } from "@/components/PageHeader";
import { Skeleton } from "@/skeleton";
import { apiFetch } from "../lib/apiFetch";
import { parseApiError } from "../lib/apiError";
import { useIsOffline } from "../lib/useOffline";
import { ConfirmDeleteDialog } from "./ConfirmDeleteDialog";
import { ListingCard } from "./ListingCard";

// S5 my-listings hub (LIST-02/03/05): the lean-card grid of the caller's own
// listings (GET /api/listings/mine through the feed contract, nextCursor null)
// with an owner row per card — a leading context-aware transition Button
// (outline xs, the UI-SPEC lifecycle table's "My Listings row button" column:
// AVAILABLE/RESERVED -> "Mark as sold", SOLD -> "Archive listing", ARCHIVED ->
// "Relist"; an absent optional status renders NO transition button — E7
// partial rule, the row degrades never breaks), outline xs "Edit" (Pencil ->
// /listings/:slug/edit, HIDDEN when status === SOLD per D-04 — the server
// rejects edits after SOLD, the UI never offers the dead click), and
// destructive xs "Delete" (Trash2 -> the shared S3 ConfirmDeleteDialog).
// COMPOSE route: ListingCard is a whole-card Link, so the owner row sits
// OUTSIDE the link, beneath the card; cards stamp themselves from the 04-01
// mine payload's optional status (D-06) — this page passes the
// stampAllStatuses opt-in (UI-08) so EVERY payload status stamps, including
// Available on the success ink. The transition mutation PATCHes
// /api/listings/:slug/status { target } and re-renders from server truth —
// NEVER an optimistic status flip (stamps are trust-bearing, T-04-07); a 409
// ADDITIONALLY invalidates ["my-listings"] so the race loser's row snaps to
// the CURRENT status (roadmap criterion 2). Transition conflicts and the
// relist 429 mount in the SAME page-level destructive Alert slot as delete
// failures (one slot, above the grid) — the server message verbatim via
// parseApiError. Cards are never optimistically removed or restyled.
// ["my-listings"] is the query key the create/edit/delete/transition
// mutations invalidate, so every change refetches this hub.

// Copywriting Contract rows (binding). NETWORK_ERROR_COPY is split into
// cause + next step (the FeedPage P10 precedent): the page-level query
// failure re-houses into ErrorState with the heading/body rendered
// separately; the ONE mutation-failure Alert slot keeps the combined
// constant (Alert = row/panel scope, ErrorState = page scope).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";
const NETWORK_ERROR_CAUSE = "Can't reach the marketplace";
const NETWORK_ERROR_NEXT_STEP = "Check your connection and try again.";
const EMPTY_HEADING = "You haven't posted anything yet";
const EMPTY_BODY =
  "Something in your room you no longer use? Post it in under a minute.";
// STATES-03 stale-data label (19-03; the 19-CONTEXT byte lock — em dash
// U+2014, no period, no action verb): the muted list-surface truth shown
// while offline AND the query holds rendered data. Text-only row at the
// 14px label rung (never text-xs); the isSuccess gate keeps it off
// skeletons/errors by construction; it clears when the reconnect refetch
// lands fresh data. Co-exists with the shell OfflineBanner by design (two
// inks: warning strip vs muted row).
const OFFLINE_LABEL = "Offline — showing saved data";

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

/** The context-aware row transition per the UI-SPEC lifecycle table's "My
 * Listings row button" column: exactly ONE legal edge per status; an absent
 * optional status (or any other shape) renders NO transition button. */
function rowTransition(status: ListingStatus | undefined): {
  label: string;
  busyLabel: string;
  Icon: LucideIcon;
  target: ListingStatus;
} | null {
  switch (status) {
    case "AVAILABLE":
    case "RESERVED":
      return {
        label: "Mark as sold",
        busyLabel: "Marking as sold…",
        Icon: CircleCheck,
        target: "SOLD",
      };
    case "SOLD":
      return {
        label: "Archive listing",
        busyLabel: "Archiving…",
        Icon: Archive,
        target: "ARCHIVED",
      };
    case "ARCHIVED":
      return {
        label: "Relist",
        busyLabel: "Relisting…",
        Icon: ArchiveRestore,
        target: "AVAILABLE",
      };
    default:
      return null;
  }
}

// First-load skeleton (the P10 SkeletonCard shape, 18-03 re-voice) — 8
// default-size Card placeholders mirroring the real card anatomy in the real
// grid positions: the cover square, then the price/title/meta bars in the
// card's body order (the stale size="sm" 2-bar shape retires; the grid
// structure is unchanged).
function SkeletonCard() {
  return (
    <Card className="h-full pt-0" aria-hidden="true">
      <Skeleton className="aspect-square w-full rounded-t-xl" />
      <CardContent className="flex flex-col gap-2">
        <Skeleton className="h-5 w-1/3" />
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3 w-1/2" />
      </CardContent>
    </Card>
  );
}

export function MyListingsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [pendingDelete, setPendingDelete] = useState<{
    slug: string;
    title: string;
  } | null>(null);

  // STATES-03 (19-03): the ONE offline source (19-02's hook) — gates the
  // stale-data label below together with the mine query's isSuccess.
  const isOffline = useIsOffline();

  const mine = useQuery({
    queryKey: ["my-listings"],
    queryFn: async () => {
      const res = await apiFetch("/api/listings/mine");
      if (!res.ok) {
        throw new Error(
          parseApiError(res.status, await res.text())?.message ??
            NETWORK_ERROR_COPY,
        );
      }
      return feedResponseSchema.parse(await res.json());
    },
    placeholderData: keepPreviousData,
  });

  const deleteMutation = useMutation({
    mutationFn: async (slug: string) => {
      const res = await apiFetch(`/api/listings/${slug}`, {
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
      // The hub refetches (this page's own key); the feed drops the row too.
      void queryClient.invalidateQueries({ queryKey: ["my-listings"] });
      void queryClient.invalidateQueries({ queryKey: ["listings"] });
      setPendingDelete(null);
    },
    onError: () => {
      // Keep the card rendered; the alert below names the failure.
      setPendingDelete(null);
    },
  });

  // Status transition (LIST-05, 04-01 PATCH /:slug/status): server-truth
  // re-render only — NEVER an optimistic status flip (T-04-07). While pending,
  // the tapped row's button disables and shows Loader2 + its busy label; other
  // rows stay interactive.
  const transitionMutation = useMutation({
    mutationFn: async ({
      slug,
      target,
    }: {
      slug: string;
      target: ListingStatus;
    }) => {
      const res = await apiFetch(`/api/listings/${slug}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target }),
      });
      if (!res.ok) {
        throw new TransitionError(
          res.status,
          parseApiError(res.status, await res.text())?.message ??
            NETWORK_ERROR_COPY,
        );
      }
      return true;
    },
    onSuccess: () => {
      // The hub refetches (stamps + row buttons follow server truth); the
      // feed and saved page drop/refresh too.
      void queryClient.invalidateQueries({ queryKey: ["my-listings"] });
      void queryClient.invalidateQueries({ queryKey: ["listings"] });
      void queryClient.invalidateQueries({ queryKey: ["favorites"] });
    },
    onError: (error) => {
      // 409 self-correction (roadmap criterion 2): the loser's row re-renders
      // the CURRENT status so stamps/buttons snap to server truth.
      if (error instanceof TransitionError && error.status === 409) {
        void queryClient.invalidateQueries({ queryKey: ["my-listings"] });
      }
    },
  });

  const items = mine.data?.items ?? [];
  const errorMessage =
    mine.error instanceof Error ? mine.error.message : NETWORK_ERROR_COPY;
  // WR-03 server-message convention (P10 precedent): the parsed server
  // message renders verbatim in the ErrorState heading when present; the
  // fixed cause renders otherwise (the fallback path — an unparseable body —
  // carries the combined constant, so the sentinel comparison routes it to
  // the fixed cause).
  const queryErrorHeading =
    mine.error instanceof Error && errorMessage !== NETWORK_ERROR_COPY
      ? errorMessage
      : NETWORK_ERROR_CAUSE;
  // ONE page-level destructive slot (E6): whichever mutation failed last —
  // a transition conflict/429 or the delete failure — renders here, above
  // the grid.
  const pageError = transitionMutation.isError
    ? transitionMutation.error instanceof Error
      ? transitionMutation.error.message
      : NETWORK_ERROR_COPY
    : deleteMutation.isError
      ? deleteMutation.error instanceof Error
        ? deleteMutation.error.message
        : NETWORK_ERROR_COPY
      : null;

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6">
      <div className="flex flex-col gap-4">
        {/* PageHeader masthead (18-03): title only — no meta/actions slots. */}
        <PageHeader title="My listings" />

        {/* Transition/delete failure alert (E6/E10): ONE slot above the grid;
            the server message renders verbatim via parseApiError. The card was
            never optimistically removed, restyled, or status-flipped. */}
        {pageError && (
          <Alert variant="destructive">
            <AlertDescription>{pageError}</AlertDescription>
          </Alert>
        )}

        {mine.isPending ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 8 }, (_, index) => (
              <SkeletonCard key={index} />
            ))}
          </div>
        ) : mine.isError ? (
          // Page-scope query failure (the FeedPage P10 precedent + the WR-03
          // server-message convention): ErrorState with the parsed server
          // message verbatim in the heading slot when present, the fixed
          // cause otherwise; the ONE "Try again" re-fires the query. The
          // mutation-failure Alert above stays the row/panel surface
          // (ErrorState.tsx scope rule — ErrorState replaces the page only).
          <div className="mt-6">
            <ErrorState
              heading={queryErrorHeading}
              body={NETWORK_ERROR_NEXT_STEP}
              action={
                <Button type="button" onClick={() => void mine.refetch()}>
                  Try again
                </Button>
              }
            />
          </div>
        ) : (
          <>
            {/* STATES-03 stale-data label (19-03): ONE mount at the
                data-region top; the isSuccess gate excludes skeletons/errors
                by construction and the label clears when the reconnect
                refetch lands fresh data. */}
            {isOffline && mine.isSuccess && (
              <p role="status" className="text-sm text-muted-foreground">
                {OFFLINE_LABEL}
              </p>
            )}
            {items.length === 0 ? (
              // Empty (locked copy, §Copywriting Contract) re-housed into the
              // EmptyState geometry — copy byte-identical; the CTA stays the
              // default-variant "Post a listing".
              <div className="mt-6">
                <EmptyState
                  heading={EMPTY_HEADING}
                  body={EMPTY_BODY}
                  action={
                    <Button
                      type="button"
                      onClick={() => navigate("/listings/new")}
                    >
                      Post a listing
                    </Button>
                  }
                />
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                {items.map((item) => {
                  // D-09 (06-05): a moderator-removed row renders NO owner
                  // actions — rowTransition returns null for marker rows
                  // regardless of status (a tombstone has no status) and
                  // Edit/Delete never render (both 404 on a tombstone — the
                  // UI never offers a dead click). The card body still renders
                  // normally with the stamp from ListingCard; the row renders
                  // empty for tombstones.
                  const action = item.moderatorRemoved
                    ? null
                    : rowTransition(item.status);
                  const rowPending =
                    transitionMutation.isPending &&
                    transitionMutation.variables?.slug === item.slug;
                  return (
                    <div key={item.slug} className="flex flex-col gap-2">
                      <ListingCard listing={item} stampAllStatuses />
                      {/* Owner row — OUTSIDE the card's whole-card Link (compose
                          route); xs buttons per the S5 contract. The row wraps to
                          a second line rather than clipping (E6). Suppressed
                          entirely on moderator-removed rows (D-09). */}
                      {!item.moderatorRemoved && (
                        <div className="flex flex-wrap gap-2">
                          {action && (
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              disabled={rowPending}
                              aria-busy={rowPending || undefined}
                              onClick={() => {
                                transitionMutation.reset();
                                transitionMutation.mutate({
                                  slug: item.slug,
                                  target: action.target,
                                });
                              }}
                            >
                              {rowPending ? (
                                <Loader2
                                  aria-hidden="true"
                                  className="animate-spin"
                                />
                              ) : (
                                <action.Icon aria-hidden="true" />
                              )}
                              {rowPending ? action.busyLabel : action.label}
                            </Button>
                          )}
                          {/* D-04: Edit hidden when SOLD — the server rejects
                            edits after SOLD; an absent status keeps the
                            Phase 3 row. */}
                          {item.status !== "SOLD" && (
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() =>
                                navigate(`/listings/${item.slug}/edit`)
                              }
                            >
                              <Pencil aria-hidden="true" />
                              Edit
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="destructive"
                            size="xs"
                            onClick={() => {
                              deleteMutation.reset();
                              setPendingDelete({
                                slug: item.slug,
                                title: item.title,
                              });
                            }}
                          >
                            <Trash2 aria-hidden="true" />
                            Delete
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      <ConfirmDeleteDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        listingTitle={pendingDelete?.title ?? ""}
        busy={deleteMutation.isPending}
        onConfirm={() => {
          if (pendingDelete) deleteMutation.mutate(pendingDelete.slug);
        }}
      />
    </main>
  );
}
