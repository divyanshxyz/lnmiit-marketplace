import { feedResponseSchema } from "@lnm/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Alert, AlertDescription } from "@/alert";
import { Button } from "@/button";
import { Card, CardContent } from "@/card";
import { Skeleton } from "@/skeleton";
import { apiFetch } from "../lib/apiFetch";
import { parseApiError } from "../lib/apiError";
import { ConfirmDeleteDialog } from "./ConfirmDeleteDialog";
import { ListingCard } from "./ListingCard";

// S5 my-listings hub (LIST-02/03): the lean-card grid of the caller's own
// listings (GET /api/listings/mine through the feed contract, nextCursor null)
// with an owner row per card — outline xs "Edit" (Pencil -> /listings/:slug/edit)
// and destructive xs "Delete" (Trash2 -> the shared S3 ConfirmDeleteDialog).
// COMPOSE route: ListingCard is a whole-card Link, so the owner row sits OUTSIDE
// the link, beneath the card — ListingCard.tsx itself stays untouched (the D-02
// fixed 5-part card anatomy is preserved for the feed). No filters row here;
// per-listing status filters are Phase 4 scope. Delete failure keeps the card
// and mounts the destructive alert — never optimistic removal. ["my-listings"]
// is the query key the create/edit/delete mutations already invalidate (03-08
// form, this page's own delete), so edits and deletes refetch this hub.

// Copywriting Contract rows (binding).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";
const EMPTY_HEADING = "You haven't posted anything yet";
const EMPTY_BODY =
  "Something in your room you no longer use? Post it in under a minute.";

// First-load skeleton — 8 Card-shaped placeholders in the real grid positions.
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

export function MyListingsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [pendingDelete, setPendingDelete] = useState<{
    slug: string;
    title: string;
  } | null>(null);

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

  const items = mine.data?.items ?? [];
  const errorMessage =
    mine.error instanceof Error ? mine.error.message : NETWORK_ERROR_COPY;

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6">
      <div className="flex flex-col gap-4">
        <h1 className="font-heading text-xl font-semibold">My listings</h1>

        {/* Delete failure alert (E9): the card was never removed optimistically. */}
        {deleteMutation.isError && (
          <Alert variant="destructive">
            <AlertDescription>
              {deleteMutation.error instanceof Error
                ? deleteMutation.error.message
                : NETWORK_ERROR_COPY}
            </AlertDescription>
          </Alert>
        )}

        {mine.isPending ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 8 }, (_, index) => (
              <SkeletonCard key={index} />
            ))}
          </div>
        ) : mine.isError ? (
          <Alert variant="destructive">
            <AlertDescription className="flex items-center justify-between gap-3">
              <span>{errorMessage}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => void mine.refetch()}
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
            <p className="text-muted-foreground max-w-sm text-sm">
              {EMPTY_BODY}
            </p>
            <Button type="button" onClick={() => navigate("/listings/new")}>
              Post a listing
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {items.map((item) => (
              <div key={item.slug} className="flex flex-col gap-2">
                <ListingCard listing={item} />
                {/* Owner row — OUTSIDE the card's whole-card Link (compose
                    route); xs buttons per the S5 contract. */}
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => navigate(`/listings/${item.slug}/edit`)}
                  >
                    <Pencil aria-hidden="true" />
                    Edit
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="xs"
                    onClick={() => {
                      deleteMutation.reset();
                      setPendingDelete({ slug: item.slug, title: item.title });
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                    Delete
                  </Button>
                </div>
              </div>
            ))}
          </div>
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
