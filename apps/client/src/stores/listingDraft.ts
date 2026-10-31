import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

// Listing draft store (D-08): the create form's fields plus the already-uploaded
// image public_ids auto-persist to localStorage and restore on return — the
// "<60 seconds to post" recovery path. Server-side drafts DO NOT EXIST (D-08
// rejected the schema surface); this store is browser-local only, and restored
// values still pass the same RHF + zodResolver validation as fresh input before
// any submit (T-03-11 — a hand-edited localStorage draft cannot bypass bounds).
//
// Store idiom copied from stores/session.ts (curried create, header-comment
// discipline) extended with the persist middleware. Zustand's persist has NO
// built-in TTL (03-RESEARCH Pattern 6), so the ~7-day stale-draft expiry is
// hand-rolled: a savedAt timestamp rides the persisted state and
// onRehydrateStorage discards anything older. Edit mode never touches this store.
export interface ListingDraftFields {
  title: string;
  description: string;
  category: string;
  price: string;
  condition: string;
  hostel: string;
  negotiable: boolean;
}

/** The draft's persisted data slice — setDraft stamps savedAt itself. */
interface ListingDraftData {
  fields: ListingDraftFields;
  imagePublicIds: string[];
  savedAt: number | null;
}

export interface ListingDraftState extends ListingDraftData {
  setDraft: (partial: Partial<Omit<ListingDraftData, "savedAt">>) => void;
  clearDraft: () => void;
}

export const EMPTY_LISTING_FIELDS: ListingDraftFields = {
  title: "",
  description: "",
  category: "",
  price: "",
  condition: "",
  hostel: "",
  negotiable: false,
};

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export const useListingDraft = create<ListingDraftState>()(
  persist(
    (set) => ({
      fields: EMPTY_LISTING_FIELDS,
      imagePublicIds: [],
      savedAt: null,
      setDraft: (partial) =>
        set((state) => ({ ...state, ...partial, savedAt: Date.now() })),
      clearDraft: () =>
        set({
          fields: EMPTY_LISTING_FIELDS,
          imagePublicIds: [],
          savedAt: null,
        }),
    }),
    {
      name: "mp-listing-draft",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      // D-08 expiry (Pattern 6): a draft older than 7 days is discarded the
      // moment it rehydrates — the user lands on a clean form, never a stale one.
      onRehydrateStorage: () => (state) => {
        if (
          state &&
          state.savedAt !== null &&
          Date.now() - state.savedAt > SEVEN_DAYS_MS
        ) {
          state.clearDraft();
        }
      },
    },
  ),
);
