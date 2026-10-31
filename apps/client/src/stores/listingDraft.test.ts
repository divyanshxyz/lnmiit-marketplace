import { beforeEach, describe, expect, it } from "vitest";
import {
  EMPTY_LISTING_FIELDS,
  useListingDraft,
  type ListingDraftFields,
} from "./listingDraft";

// D-08 draft store unit proof: setDraft persists fields + savedAt (asserted via
// the store's persisted localStorage state), the 7-day expiry hand-roll clears
// an 8-day-old draft on rehydrate and keeps a 6-day-old one, and clearDraft
// empties everything. Rehydration is exercised through the store's own
// persist.rehydrate() against a seeded "mp-listing-draft" payload.

const DAY_MS = 24 * 60 * 60 * 1000;

interface PersistedDraft {
  state: {
    fields: ListingDraftFields;
    imagePublicIds: string[];
    savedAt: number | null;
  };
  version: number;
}

function seedDraftStorage(
  savedAt: number,
  fields?: Partial<ListingDraftFields>,
) {
  const payload: PersistedDraft = {
    state: {
      fields: { ...EMPTY_LISTING_FIELDS, ...fields },
      imagePublicIds: ["listings/seeded01"],
      savedAt,
    },
    version: 1,
  };
  localStorage.setItem("mp-listing-draft", JSON.stringify(payload));
}

function persistedState(): PersistedDraft["state"] | null {
  const raw = localStorage.getItem("mp-listing-draft");
  if (raw === null) return null;
  return (JSON.parse(raw) as PersistedDraft).state;
}

describe("listingDraft store (D-08)", () => {
  beforeEach(() => {
    localStorage.clear();
    useListingDraft.setState({
      fields: EMPTY_LISTING_FIELDS,
      imagePublicIds: [],
      savedAt: null,
    });
  });

  it("setDraft persists fields + imagePublicIds and stamps savedAt into localStorage", async () => {
    await useListingDraft.persist.rehydrate();
    const before = Date.now();
    useListingDraft.getState().setDraft({
      fields: { ...EMPTY_LISTING_FIELDS, title: "Hero Sprint pro cycle" },
      imagePublicIds: ["listings/abc123"],
    });
    expect(useListingDraft.getState().fields.title).toBe(
      "Hero Sprint pro cycle",
    );
    expect(useListingDraft.getState().imagePublicIds).toEqual([
      "listings/abc123",
    ]);
    const persisted = persistedState();
    expect(persisted?.fields.title).toBe("Hero Sprint pro cycle");
    expect(persisted?.imagePublicIds).toEqual(["listings/abc123"]);
    expect(persisted?.savedAt).not.toBeNull();
    expect(persisted?.savedAt).toBeGreaterThanOrEqual(before);
  });

  it("keeps a 6-day-old draft on rehydrate (inside the 7-day window)", async () => {
    seedDraftStorage(Date.now() - 6 * DAY_MS, { title: "BH1 mattress" });
    await useListingDraft.persist.rehydrate();
    expect(useListingDraft.getState().fields.title).toBe("BH1 mattress");
    expect(useListingDraft.getState().imagePublicIds).toEqual([
      "listings/seeded01",
    ]);
    expect(useListingDraft.getState().savedAt).not.toBeNull();
  });

  it("clears an 8-day-old draft on rehydrate (7-day expiry, Pattern 6)", async () => {
    seedDraftStorage(Date.now() - 8 * DAY_MS, { title: "stale draft" });
    await useListingDraft.persist.rehydrate();
    expect(useListingDraft.getState().fields).toEqual(EMPTY_LISTING_FIELDS);
    expect(useListingDraft.getState().imagePublicIds).toEqual([]);
    expect(useListingDraft.getState().savedAt).toBeNull();
  });

  it("clearDraft empties fields, images, and savedAt", async () => {
    seedDraftStorage(Date.now(), { title: "doomed draft" });
    await useListingDraft.persist.rehydrate();
    expect(useListingDraft.getState().fields.title).toBe("doomed draft");
    useListingDraft.getState().clearDraft();
    expect(useListingDraft.getState().fields).toEqual(EMPTY_LISTING_FIELDS);
    expect(useListingDraft.getState().imagePublicIds).toEqual([]);
    expect(useListingDraft.getState().savedAt).toBeNull();
    expect(persistedState()?.savedAt).toBeNull();
  });
});
