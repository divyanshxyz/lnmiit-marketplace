import { savedListingsResponseSchema, type SavedListing } from "@lnm/shared";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Alert, AlertDescription } from "@/alert";
import { Button } from "@/button";
import { Card, CardContent } from "@/card";
import { Skeleton } from "@/skeleton";
import { apiFetch } from "../lib/apiFetch";
import { parseApiError } from "../lib/apiError";
import { useFavoriteToggle } from "../lib/useFavorites";
import { useSession } from "../stores/session";
import { ListingCard } from "./ListingCard";

// S6 saved items (FAV-02, 04-05): the favorites hub behind the UX-only
// RequireAuth (the server re-checks) — h1 "Saved items" (the My listings h1
// pattern), the feed-identical grid of standard ListingCards with hearts
// PRE-CHECKED (every rendered row is saved) and D-06 stamps from the carried
// CURRENT status (savedListingSchema REQUIRED-izes status — SOLD/ARCHIVED
// favorites stay listed, stamped, the literal FAV-02). Order renders as
// delivered: the 04-02 server join orders most-recently-saved first and drops
// tombstoned favorites, so ghost cards are structurally impossible and a
// cover-less favorite renders the card's bg-muted defensive square. Unsave =
// the shared heart mutation — the ONE surface where the heart removes a card
// (S6.4): the identity-scoped ["favorites","items",userId] onMutate update
// drops the card optimistically and the onError rollback puts it back (E14 —
// the snap-back is the feedback, no per-card toast). No status tabs, no count
// line (v1).

// Copywriting Contract rows (binding).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";
const EMPTY_HEADING = "No favorites yet";
const EMPTY_BODY = "Tap the heart on any listing to keep track of it here.";

// First-load skeleton — 8 Card-shaped placeholders in the real grid positions
// (never a spinner-only page, never a flash of the empty state, E8).
function SkeletonCard() {
  return (
    <Card size="sm" className="h-full pt-0" aria-hidden="true">
      <Skeleton className="aspect-square w-full rounded-t-xl" />
      <CardContent className="flex flex-col gap-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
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
  });

  const items = favorites.data?.items ?? [];
  const errorMessage =
    favorites.error instanceof Error
      ? favorites.error.message
      : NETWORK_ERROR_COPY;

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
        <h1 className="font-heading text-xl font-semibold">Saved items</h1>

        {favorites.isPending ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 8 }, (_, index) => (
              <SkeletonCard key={index} />
            ))}
          </div>
        ) : favorites.isError ? (
          <Alert variant="destructive">
            <AlertDescription className="flex items-center justify-between gap-3">
              <span>{errorMessage}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => void favorites.refetch()}
              >
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <h2 className="font-heading text-xl font-semibold">
              {EMPTY_HEADING}
            </h2>
            <p className="max-w-sm text-sm text-muted-foreground">
              {EMPTY_BODY}
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={() => navigate("/")}
            >
              Browse listings
            </Button>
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
              />
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
