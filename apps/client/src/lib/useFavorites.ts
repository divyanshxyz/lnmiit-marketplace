import {
  favoriteIdsResponseSchema,
  type SavedListing,
  type SavedListingsResponse,
} from "@lnm/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "../stores/session";
import { apiFetch } from "./apiFetch";
import { parseApiError } from "./apiError";

// Favorites client state (FAV-01, 04-05): ONE light ["favorites","ids"] snapshot
// drives EVERY heart on the feed and detail surfaces (A6 — one query, all
// hearts), and ONE shared toggle mutation carries the phase's only optimistic
// surface (hearts — status is NEVER optimistic, T-04-07's trust rule). The
// mutation implements the research idiom exactly once per tap: cancel in-flight
// favorites fetches (the ["favorites"] PREFIX matches both the ids and items
// keys) -> snapshot BOTH caches -> optimistic add/remove (the slug in the ids
// set; the card in the saved page's items cache) -> roll BOTH snapshots back on
// error (E14: the snap-back is the feedback, no per-card toast) -> invalidate
// the prefix on settle so server truth re-renders. 401s ride apiFetch's
// session-expired redirect (the store flips anonymous before the error lands,
// so no extra handling here).

// Copywriting Contract row (binding).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";

/** One heart toggle's variables: `saved` is the state AT TAP TIME (true =
 * unsave -> DELETE), and `card` — when the caller holds the full saved shape —
 * lets onMutate insert the card into the saved page's items cache optimistically
 * (most-recently-saved first). */
export interface FavoriteToggleVariables {
  slug: string;
  saved: boolean;
  card?: SavedListing;
}

/**
 * The favorites slug snapshot (["favorites","ids"]): GET /api/favorites/ids
 * parsed through the shared contract. Enabled only for authenticated sessions —
 * anonymous visitors never fetch favorites; their heart taps redirect to auth in
 * the consuming surfaces (Phase 3 D-03 rule). E2: while this loads or has
 * errored, consuming surfaces render hearts unsaved + disabled — no save races
 * the snapshot; saved state lands with the data.
 */
export function useFavoriteSlugs() {
  const status = useSession((s) => s.status);
  return useQuery({
    queryKey: ["favorites", "ids"],
    enabled: status === "authenticated",
    queryFn: async (): Promise<string[]> => {
      const res = await apiFetch("/api/favorites/ids");
      if (!res.ok) {
        throw new Error(
          parseApiError(res.status, await res.text())?.message ??
            NETWORK_ERROR_COPY,
        );
      }
      return favoriteIdsResponseSchema.parse(await res.json()).slugs;
    },
  });
}

/**
 * The shared optimistic heart toggle (FAV-01). The cancel -> snapshot ->
 * optimistic set -> rollback -> invalidate chain runs exactly once per tap; the
 * disabled-while-pending heart prevents double-fires (E14).
 */
export function useFavoriteToggle() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ slug, saved }: FavoriteToggleVariables) => {
      const res = await apiFetch(`/api/favorites/${slug}`, {
        method: saved ? "DELETE" : "POST",
      });
      if (!res.ok) {
        throw new Error(
          parseApiError(res.status, await res.text())?.message ??
            NETWORK_ERROR_COPY,
        );
      }
      return true;
    },
    onMutate: async ({ slug, saved, card }) => {
      // Prefix cancel — ["favorites"] matches BOTH the ids and items keys.
      await queryClient.cancelQueries({ queryKey: ["favorites"] });
      const prevIds = queryClient.getQueryData<string[]>(["favorites", "ids"]);
      const prevItems = queryClient.getQueryData<SavedListingsResponse>([
        "favorites",
        "items",
      ]);
      if (prevIds) {
        queryClient.setQueryData<string[]>(
          ["favorites", "ids"],
          saved
            ? prevIds.filter((entry) => entry !== slug)
            : prevIds.includes(slug)
              ? prevIds
              : [...prevIds, slug],
        );
      }
      // The saved page's items cache: the ONE surface where a heart removes a
      // card (S6.4). Unsave removes it; save prepends the caller's full card
      // (most-recently-saved first) when one was supplied.
      if (prevItems) {
        queryClient.setQueryData<SavedListingsResponse>(
          ["favorites", "items"],
          saved
            ? { items: prevItems.items.filter((item) => item.slug !== slug) }
            : card && !prevItems.items.some((item) => item.slug === slug)
              ? { items: [card, ...prevItems.items] }
              : prevItems,
        );
      }
      return { prevIds, prevItems };
    },
    onError: (_error, _variables, context) => {
      // Roll BOTH snapshots back — the optimistic cache must never masquerade
      // as server truth after a failure (plan trust boundary).
      if (context?.prevIds) {
        queryClient.setQueryData(["favorites", "ids"], context.prevIds);
      }
      if (context?.prevItems) {
        queryClient.setQueryData(["favorites", "items"], context.prevItems);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["favorites"] });
    },
  });
}
