import {
  favoriteIdsResponseSchema,
  type SavedListing,
  type SavedListingsResponse,
} from "@lnm/shared";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useSession } from "../stores/session";
import { apiFetch } from "./apiFetch";
import { parseApiError } from "./apiError";

// Favorites client state (FAV-01, 04-05): ONE light ["favorites","ids",userId]
// snapshot drives EVERY heart on the feed and detail surfaces (A6 — one query,
// all hearts), and ONE shared toggle mutation carries the phase's only
// optimistic surface (hearts — status is NEVER optimistic, T-04-07's trust
// rule). Both cache keys are SCOPED BY SESSION IDENTITY (04-review M-02): the
// third key segment is the session user's id, so a logout or an account switch
// lands on a different key with no cached data — the previous user's saved
// slugs can never render for the next identity (filled hearts after logout,
// cross-account bleed within staleTime, and the inverted first toggle all
// require the same-key reuse this scoping removes; the ["favorites"] PREFIX
// invalidations below keep matching both scoped keys). The mutation implements
// the research idiom exactly once per tap: cancel in-flight favorites fetches
// -> snapshot BOTH caches -> optimistic add/remove (the slug in the ids set;
// the card in the saved page's items cache) -> roll BOTH snapshots back on
// error (E14: the snap-back is the feedback, no per-card toast) -> invalidate
// the prefix on settle so server truth re-renders. 401s ride apiFetch's
// session-expired redirect (the store flips anonymous before the error lands,
// so no extra handling here).
//
// WR-01 closure (05-04, the open 04-REVIEW advisory): the rollback is
// IDENTITY-SAFE. TanStack v5 updates a PENDING mutation's options in place on
// every re-render (mutationObserver.setOptions), so a mid-flight identity
// change (session-expiry 401) re-renders this hook and the per-render `userId`
// closures in onError/onSettled would retarget the rollback to the WRONG cache
// key — the old identity's optimistic data stranded, the new identity's entry
// corrupted. The tap-time identity therefore rides the mutation CONTEXT:
// onMutate stamps idsKey/itemsKey and snapshots under them; onError/onSettled
// read the keys from `context`, never from the closure. Defense-in-depth, the
// whole favorites subtree is purged on any identity transition
// (useFavoritesIdentityPurge — Pattern 8). Regression: useFavorites.test.ts.

// Copywriting Contract row (binding).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";

/** The identity-scoped favorites cache keys (04-review M-02) — the exact shape
 * carried through the mutation context so the rollback can never retarget. */
type FavoritesIdsKey = ["favorites", "ids", string | null];
type FavoritesItemsKey = ["favorites", "items", string | null];

/** Mutation context (WR-01): the TAP-TIME identity's keys + both snapshots. */
interface FavoriteToggleContext {
  prevIds: string[] | undefined;
  prevItems: SavedListingsResponse | undefined;
  idsKey: FavoritesIdsKey;
  itemsKey: FavoritesItemsKey;
}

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
 * WR-01 defense-in-depth (Pattern 8): purge the WHOLE favorites subtree when
 * the session identity transitions — including to null on logout. The
 * identity-scoped keys (M-02) already isolate renders, but a mid-flight
 * identity change must also drop every cached favorites entry so no stale
 * snapshot can survive an account switch and feed a later rollback. Mounted by
 * both favorites hooks (cohesion: the purge lives with the keys it guards);
 * the removal is idempotent across instances. The first observed identity
 * never triggers a purge — remounting a surface must not wipe live caches.
 */
function useFavoritesIdentityPurge() {
  const queryClient = useQueryClient();
  // The same identity segment the cache keys use — one definition of identity
  // for keys, rollbacks, and the purge.
  const userId = useSession((s) => s.user?.id ?? null);
  const prevIdentityRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const prev = prevIdentityRef.current;
    prevIdentityRef.current = userId;
    if (prev !== undefined && prev !== userId) {
      queryClient.removeQueries({ queryKey: ["favorites"] });
    }
  }, [userId, queryClient]);
}

/**
 * The favorites slug snapshot (["favorites","ids",userId] — identity-scoped,
 * 04-review M-02): GET /api/favorites/ids parsed through the shared contract.
 * Enabled only for authenticated sessions — anonymous visitors never fetch
 * favorites; their heart taps redirect to auth in the consuming surfaces
 * (Phase 3 D-03 rule). E2: while this loads or has errored, consuming surfaces
 * render hearts unsaved + disabled — no save races the snapshot; saved state
 * lands with the data.
 */
export function useFavoriteSlugs() {
  useFavoritesIdentityPurge();
  const status = useSession((s) => s.status);
  const userId = useSession((s) => s.user?.id ?? null);
  return useQuery({
    queryKey: ["favorites", "ids", userId],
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
 * disabled-while-pending heart prevents double-fires (E14). The tap-time keys
 * and snapshots ride the mutation CONTEXT (WR-01 — identity-safe rollback).
 */
export function useFavoriteToggle() {
  const queryClient = useQueryClient();
  useFavoritesIdentityPurge();
  // The same identity segment the snapshot hooks use (04-review M-02): the
  // optimistic writes must land on the CURRENT user's cache entry — an
  // anonymous tap never reaches here (surfaces redirect first, Phase 3 D-03).
  // Read at TAP TIME into the context (WR-01): never re-read in onError.
  const userId = useSession((s) => s.user?.id ?? null);
  return useMutation<
    boolean,
    Error,
    FavoriteToggleVariables,
    FavoriteToggleContext
  >({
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
      // Prefix cancel — ["favorites"] matches BOTH the (identity-scoped) ids
      // and items keys.
      await queryClient.cancelQueries({ queryKey: ["favorites"] });
      // WR-01: the TAP-TIME identity stamps these keys and rides the context —
      // a mid-flight identity change must not retarget the rollback.
      const idsKey: FavoritesIdsKey = ["favorites", "ids", userId];
      const itemsKey: FavoritesItemsKey = ["favorites", "items", userId];
      const prevIds = queryClient.getQueryData<string[]>(idsKey);
      const prevItems =
        queryClient.getQueryData<SavedListingsResponse>(itemsKey);
      if (prevIds) {
        queryClient.setQueryData<string[]>(
          idsKey satisfies QueryKey,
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
          itemsKey satisfies QueryKey,
          saved
            ? { items: prevItems.items.filter((item) => item.slug !== slug) }
            : card && !prevItems.items.some((item) => item.slug === slug)
              ? { items: [card, ...prevItems.items] }
              : prevItems,
        );
      }
      return { prevIds, prevItems, idsKey, itemsKey };
    },
    onError: (_error, _variables, context) => {
      // Roll BOTH snapshots back — from the CONTEXT-carried keys (tap-time
      // identity, WR-01), never the per-render closure. The optimistic cache
      // must never masquerade as server truth after a failure.
      if (!context) return;
      if (context.prevIds) {
        queryClient.setQueryData<string[]>(context.idsKey, context.prevIds);
      }
      if (context.prevItems) {
        queryClient.setQueryData<SavedListingsResponse>(
          context.itemsKey,
          context.prevItems,
        );
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["favorites"] });
    },
  });
}
