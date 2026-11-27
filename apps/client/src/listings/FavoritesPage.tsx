import { savedListingsResponseSchema, type SavedListing } from "@lnm/shared";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Button } from "@/button";
import { Card, CardContent } from "@/card";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageHeader } from "@/components/PageHeader";
import { Skeleton } from "@/skeleton";
import { apiFetch } from "../lib/apiFetch";
import { parseApiError } from "../lib/apiError";
import { useFavoriteToggle } from "../lib/useFavorites";
import { useIsOffline } from "../lib/useOffline";
import { useSession } from "../stores/session";
import { ListingCard } from "./ListingCard";

// S6 saved items (FAV-02, 04-05): the favorites hub behind the UX-only
// RequireAuth (the server re-checks) — the PageHeader "Saved items" masthead
// (18-03), the feed-identical grid of standard ListingCards with hearts
// PRE-CHECKED (every rendered row is saved) and D-06 stamps from the carried
// CURRENT status (savedListingSchema REQUIRED-izes status — SOLD/ARCHIVED
// favorites stay listed, stamped, the literal FAV-02). This page passes the
// stampAllStatuses opt-in (UI-09) so EVERY carried status stamps — the
// Available success-ink stamp beside the pre-checked heart (stamp top-left,
// heart top-right — zero collision, the UI-SPEC corner reconciliation). Order renders as
// delivered: the 04-02 server join orders most-recently-saved first and drops
// tombstoned favorites, so ghost cards are structurally impossible and a
// cover-less favorite renders the card's bg-muted defensive square. Unsave =
// the shared heart mutation — the ONE surface where the heart removes a card
// (S6.4): the identity-scoped ["favorites","items",userId] onMutate update
// drops the card optimistically and the onError rollback puts it back (E14 —
// the snap-back is the feedback, no per-card toast). No status tabs, no count
// line (v1).

// Copywriting Contract rows (binding). NETWORK_ERROR_COPY is split into
// cause + next step (the FeedPage P10 precedent) for the page-level query
// failure's ErrorState re-house; the combined constant stays the queryFn's
// unparseable-body fallback and feeds the sentinel comparison.
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";
const NETWORK_ERROR_CAUSE = "Can't reach the marketplace";
const NETWORK_ERROR_NEXT_STEP = "Check your connection and try again.";
const EMPTY_HEADING = "No favorites yet";
const EMPTY_BODY = "Tap the heart on any listing to keep track of it here.";
// STATES-03 stale-data label (19-03; the 19-CONTEXT byte lock — em dash
// U+2014, no period, no action verb): the muted list-surface truth shown
// while offline AND the query holds rendered data. Text-only row at the
// 14px label rung (never text-xs); the isSuccess gate keeps it off
// skeletons/errors by construction; it clears when the reconnect refetch
// lands fresh data. Co-exists with the shell OfflineBanner by design (two
// inks: warning strip vs muted row).
const OFFLINE_LABEL = "Offline — showing saved data";

// First-load skeleton (the P10 SkeletonCard shape, 18-03 re-voice — the SAME
// default-size shape as MyListingsPage's) — 8 Card placeholders mirroring the
// real card anatomy in the real grid positions: the cover square, then the
// price/title/meta bars in the card's body order (never a spinner-only page,
// never a flash of the empty state, E8).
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

export function FavoritesPage() {
  const navigate = useNavigate();
  const toggle = useFavoriteToggle();
  // Identity-scoped cache key (04-review M-02): another account's (or a past
  // session's) cached items never render here — a new identity is a new key.
  const userId = useSession((s) => s.user?.id ?? null);

  // STATES-03 (19-03): the ONE offline source (19-02's hook) — gates the
  // stale-data label below together with the favorites query's isSuccess.
  const isOffline = useIsOffline();

  const favorites = useQuery({
    queryKey: ["favorites", "items", userId],
    queryFn: async () => {
      const res = await apiFetch("/api/favorites");
      if (!res.ok) {
        throw new Error(
          parseApiError(res.status, await res.text())?.message ??
            NETWORK_ERROR_COPY,
        );
      }
      return savedListingsResponseSchema.parse(await res.json());
    },
    // The keepPreviousData placeholder is deliberately ABSENT here (CR-01, 19
    // fix leg): the key's only variable part is the session identity — a
    // placeholder would serve the previous account's rows to the new identity
    // as "success" (query-core retains the observer's last-query reference
    // across the key change; the identity purge below cannot reach it),
    // defeating the M-02 scoping alongside. Remount/refetch silence comes from
    // the cache (stale-while-revalidate), never from a placeholder.
  });

  const items = favorites.data?.items ?? [];
  const errorMessage =
    favorites.error instanceof Error
      ? favorites.error.message
      : NETWORK_ERROR_COPY;
  // WR-03 server-message convention (P10 precedent): the parsed server
  // message renders verbatim in the ErrorState heading when present; the
  // fixed cause renders otherwise (the fallback path — an unparseable body —
  // carries the combined constant, so the sentinel comparison routes it to
  // the fixed cause).
  const queryErrorHeading =
    favorites.error instanceof Error && errorMessage !== NETWORK_ERROR_COPY
      ? errorMessage
      : NETWORK_ERROR_CAUSE;

  function unsave(item: SavedListing) {
    toggle.reset();
    // `saved` is true at tap time (every rendered row is saved) -> DELETE; the
    // onMutate items-cache update removes the card optimistically and the
    // onError rollback restores it.
    toggle.mutate({ slug: item.slug, saved: true, card: item });
  }

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6">
      <div className="flex flex-col gap-4">
        {/* PageHeader masthead (18-03): title only — no meta/actions slots. */}
        <PageHeader title="Saved items" />

        {favorites.isPending ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 8 }, (_, index) => (
              <SkeletonCard key={index} />
            ))}
          </div>
        ) : favorites.isError ? (
          // Page-scope query failure (the FeedPage P10 precedent + the WR-03
          // server-message convention): ErrorState with the parsed server
          // message verbatim in the heading slot when present, the fixed
          // cause otherwise; the ONE "Try again" re-fires the query.
          <div className="mt-6">
            <ErrorState
              heading={queryErrorHeading}
              body={NETWORK_ERROR_NEXT_STEP}
              action={
                <Button type="button" onClick={() => void favorites.refetch()}>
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
            {isOffline && favorites.isSuccess && (
              <p role="status" className="text-sm text-muted-foreground">
                {OFFLINE_LABEL}
              </p>
            )}
            {items.length === 0 ? (
              // Empty (locked copy, §Copywriting Contract) re-housed into the
              // EmptyState geometry — copy byte-identical; the CTA stays the
              // outline "Browse listings" navigating to the feed.
              <div className="mt-6">
                <EmptyState
                  heading={EMPTY_HEADING}
                  body={EMPTY_BODY}
                  action={
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => navigate("/browse")}
                    >
                      Browse listings
                    </Button>
                  }
                />
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                {items.map((item) => (
                  <ListingCard
                    key={item.slug}
                    listing={item}
                    saved
                    heartDisabled={toggle.isPending}
                    onToggleSave={() => unsave(item)}
                    stampAllStatuses
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
