import type { ListingCard } from "@lnm/shared";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

// Recently-viewed store (DISC-07): a CLIENT-ONLY view history — mounting a
// listing detail page records a snapshot of the card data here and the feed's
// "Recently viewed" strip renders it. Zero backend by design (CONTEXT
// discretion): no view-tracking request EVER fires — no fetch, no server write,
// nothing for a worker to sweep. Persist idiom copied from stores/
// listingDraft.ts (curried create + persist over localStorage). NO TTL expiry:
// view history is meant to persist across visits (only the D-08 draft carries
// the 7-day rule) — the 12-item cap is the only growth bound.
/** The card snapshot a detail view records — the D-02 card fields minus the
 * server-owned createdAt and the feed-only negotiable flag. */
export type RecentlyViewedSnapshot = Pick<
  ListingCard,
  "slug" | "title" | "price" | "hostel" | "condition" | "coverPublicId"
>;

export interface RecentlyViewedItem extends RecentlyViewedSnapshot {
  viewedAt: number; // epoch ms — the strip orders most-recent-first
}

interface RecentlyViewedState {
  items: RecentlyViewedItem[];
  /** Record a detail view: dedupe by slug (previous entry removed first),
   * unshift the fresh snapshot to the front, cap at 12 (oldest dropped). */
  recordView: (snapshot: RecentlyViewedSnapshot) => void;
  clearRecent: () => void;
}

export const RECENTLY_VIEWED_CAP = 12;

export const useRecentlyViewed = create<RecentlyViewedState>()(
  persist(
    (set) => ({
      items: [],
      recordView: (snapshot) =>
        set((state) => ({
          items: [
            { ...snapshot, viewedAt: Date.now() },
            ...state.items.filter((item) => item.slug !== snapshot.slug),
          ].slice(0, RECENTLY_VIEWED_CAP),
        })),
      clearRecent: () => set({ items: [] }),
    }),
    {
      name: "mp-recently-viewed",
      version: 1,
      storage: createJSONStorage(() => localStorage),
    },
  ),
);
