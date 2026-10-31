import { beforeEach, describe, expect, it } from "vitest";
import {
  RECENTLY_VIEWED_CAP,
  useRecentlyViewed,
  type RecentlyViewedItem,
  type RecentlyViewedSnapshot,
} from "./recentlyViewed";

// DISC-07 store unit proof: most-recent-first ordering, slug dedupe (re-view
// moves to the front without growing the list), the 12-item cap, clearRecent,
// and persistence under "mp-recently-viewed". Rehydration is exercised through
// the store's own persist.rehydrate() against a seeded localStorage payload
// (listingDraft.test.ts idiom). Client-only contract: nothing here fetches.

const SNAPSHOT_A: RecentlyViewedSnapshot = {
  slug: "hero-sprint-pro-ab12cd34",
  title: "Hero Sprint pro cycle",
  price: 150000,
  hostel: "BH1",
  condition: "GOOD",
  coverPublicId: null,
};

function snapshot(
  slug: string,
  overrides: Partial<RecentlyViewedSnapshot> = {},
): RecentlyViewedSnapshot {
  return { ...SNAPSHOT_A, slug, ...overrides };
}

interface PersistedViewed {
  state: { items: RecentlyViewedItem[] };
  version: number;
}

function persistedItems(): RecentlyViewedItem[] {
  const raw = localStorage.getItem("mp-recently-viewed");
  if (raw === null) return [];
  return (JSON.parse(raw) as PersistedViewed).state.items;
}

describe("recentlyViewed store (DISC-07)", () => {
  beforeEach(() => {
    localStorage.clear();
    useRecentlyViewed.setState({ items: [] });
  });

  it("recordView adds the snapshot most-recent-first and persists under mp-recently-viewed", () => {
    useRecentlyViewed.getState().recordView(snapshot("slug-a"));
    useRecentlyViewed.getState().recordView(snapshot("slug-b"));
    expect(useRecentlyViewed.getState().items.map((i) => i.slug)).toEqual([
      "slug-b",
      "slug-a",
    ]);
    const persisted = persistedItems();
    expect(persisted.map((i) => i.slug)).toEqual(["slug-b", "slug-a"]);
    expect(persisted[0]?.viewedAt).toBeGreaterThan(0);
  });

  it("re-viewing an existing slug dedupes: moves to front, count unchanged", () => {
    useRecentlyViewed.getState().recordView(snapshot("slug-a"));
    useRecentlyViewed.getState().recordView(snapshot("slug-b"));
    const before = Date.now();
    useRecentlyViewed
      .getState()
      .recordView(
        snapshot("slug-a", { title: "Hero Sprint pro cycle (edited)" }),
      );
    const items = useRecentlyViewed.getState().items;
    expect(items).toHaveLength(2);
    expect(items.map((i) => i.slug)).toEqual(["slug-a", "slug-b"]);
    expect(items[0]?.title).toBe("Hero Sprint pro cycle (edited)");
    expect(items[0]?.viewedAt).toBeGreaterThanOrEqual(before);
  });

  it("the 13th distinct view drops the oldest entry (cap 12)", () => {
    for (let index = 1; index <= RECENTLY_VIEWED_CAP + 1; index += 1) {
      useRecentlyViewed.getState().recordView(snapshot(`slug-${index}`));
    }
    const items = useRecentlyViewed.getState().items;
    expect(items).toHaveLength(RECENTLY_VIEWED_CAP);
    expect(items[0]?.slug).toBe(`slug-${RECENTLY_VIEWED_CAP + 1}`);
    // slug-1 was the oldest — it fell off the capped list.
    expect(items.some((i) => i.slug === "slug-1")).toBe(false);
  });

  it("clearRecent empties the list and the persisted state", () => {
    useRecentlyViewed.getState().recordView(snapshot("slug-a"));
    expect(useRecentlyViewed.getState().items).toHaveLength(1);
    useRecentlyViewed.getState().clearRecent();
    expect(useRecentlyViewed.getState().items).toEqual([]);
    expect(persistedItems()).toEqual([]);
  });

  it("rehydrates a seeded history from localStorage (persist round-trip)", async () => {
    const seeded: PersistedViewed = {
      state: {
        items: [{ ...SNAPSHOT_A, viewedAt: 1 }],
      },
      version: 1,
    };
    localStorage.setItem("mp-recently-viewed", JSON.stringify(seeded));
    await useRecentlyViewed.persist.rehydrate();
    expect(useRecentlyViewed.getState().items).toEqual([
      { ...SNAPSHOT_A, viewedAt: 1 },
    ]);
  });
});
