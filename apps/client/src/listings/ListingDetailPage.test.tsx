import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRecentlyViewed } from "../stores/recentlyViewed";
import { renderListings } from "../test/listings-ui";
import { ListingDetailPage } from "./ListingDetailPage";

// UI-SPEC S3 state contract, checkable: gallery thumbs with accessible names +
// the E4 counter/main-image sync, owner vs non-owner actions, the 404 gone
// state, DISC-07 view recording (once per mount, 6-field snapshot), the
// more-from-seller strip's hidden-at-zero rule, and the delete dialog with the
// verbatim Copywriting Contract copy (failure keeps the listing rendered).
// Transport: apiFetch rides the stubbed global fetch (Phase 2 test idiom).
// The page mounts inside a real <Routes> match — useParams must see :slug.

const SLUG = "hero-sprint-pro-ab12cd34";

function jsonRes(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const ERROR_BODY = {
  error: { code: "NOT_FOUND", message: "Listing not found." },
};

const DETAIL = {
  slug: SLUG,
  title: "Hero Sprint pro cycle",
  price: 150000, // paise → ₹1,500
  condition: "GOOD",
  negotiable: true,
  hostel: "BH1",
  coverPublicId: "listings/cover01",
  createdAt: "2026-10-30T10:00:00.000Z", // "1d ago"
  description: "Well used cycle.\nSecond line.",
  category: "CYCLES",
  status: "AVAILABLE",
  images: [
    { publicId: "listings/cover01", sortOrder: 0 },
    { publicId: "listings/second02", sortOrder: 1 },
    { publicId: "listings/third03", sortOrder: 2 },
  ],
  seller: {
    displayName: "Test Student",
    hostel: "BH1",
    batch: 2023,
    memberSince: "2023-08-15T00:00:00.000Z",
  },
  isOwner: false,
  updatedAt: "2026-10-30T10:00:00.000Z", // == createdAt → no "· edited"
  moreFromSeller: [],
};

/** Stub fetch for the detail endpoint (GET) and optionally DELETE. */
function stubDetail(
  detail: unknown,
  status = 200,
  deleteStatus = 200,
): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === `/api/listings/${SLUG}`) {
        if (init?.method === "DELETE") {
          return jsonRes(
            deleteStatus === 200 ? { ok: true } : ERROR_BODY,
            deleteStatus,
          );
        }
        return jsonRes(detail, status);
      }
      return jsonRes(ERROR_BODY, 404);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** Mount the page at its real route (useParams needs the :slug match). */
function mountDetail(
  detail: unknown = DETAIL,
  status = 200,
  deleteStatus = 200,
) {
  const fetchMock = stubDetail(detail, status, deleteStatus);
  const render = renderListings(
    <Routes>
      <Route path="/listings/:slug" element={<ListingDetailPage />} />
    </Routes>,
    { route: `/listings/${SLUG}`, session: "anonymous" },
  );
  return { fetchMock, ...render };
}

beforeEach(() => {
  localStorage.clear();
  useRecentlyViewed.setState({ items: [] });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useRecentlyViewed.setState({ items: [] });
});

describe("ListingDetailPage — gallery (S3.1, backstop E4)", () => {
  it("renders thumbs with 'View image N' accessible names and swaps main image + counter together", async () => {
    const { container } = mountDetail();
    await screen.findByText(DETAIL.title);
    // Main image starts on the first (sortOrder) image; counter "1 / 3".
    const mainImg = container.querySelector("main img");
    expect(mainImg?.getAttribute("src")).toContain("listings/cover01");
    expect(screen.getByText("1 / 3")).toBeTruthy();
    // Thumbs carry the accessible names; tap swaps main image AND counter.
    await userEvent.click(screen.getByRole("button", { name: "View image 2" }));
    expect(container.querySelector("main img")?.getAttribute("src")).toContain(
      "listings/second02",
    );
    expect(screen.getByText("2 / 3")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "View image 3" }));
    expect(screen.getByText("3 / 3")).toBeTruthy();
    expect(container.querySelector("main img")?.getAttribute("src")).toContain(
      "listings/third03",
    );
  });

  it("renders the facts block: price, two-line-max title, status + chips, posted/edited line", async () => {
    mountDetail({
      ...DETAIL,
      updatedAt: "2026-10-31T08:00:00.000Z", // differs → "· edited"
    });
    await screen.findByText(DETAIL.title);
    expect(screen.getByText("₹1,500")).toBeTruthy();
    expect(screen.getByText("Available")).toBeTruthy();
    expect(screen.getByText("Good")).toBeTruthy();
    expect(screen.getByText("Negotiable")).toBeTruthy();
    expect(screen.getByText("Cycles")).toBeTruthy();
    // BH1 renders twice: the facts hostel badge AND the seller-card badge.
    expect(screen.getAllByText("BH1").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/posted .* · edited/)).toBeTruthy();
  });
});

describe("ListingDetailPage — owner actions and the delete dialog (S3.5)", () => {
  it("shows Edit/Delete only for the owner and never a buyer CTA", async () => {
    mountDetail();
    await screen.findByText(DETAIL.title);
    expect(screen.queryByRole("button", { name: "Edit listing" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete listing" })).toBeNull();
    expect(screen.queryByText(/Chat with seller/i)).toBeNull();
    cleanup();
    mountDetail({ ...DETAIL, isOwner: true });
    expect(await screen.findByText(DETAIL.title)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit listing" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete listing" })).toBeTruthy();
  });

  it("opens the delete dialog with the verbatim contract copy and deletes on confirm", async () => {
    const { fetchMock } = mountDetail({ ...DETAIL, isOwner: true });
    await screen.findByText(DETAIL.title);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Delete listing" }));
    expect(screen.getByText("Delete this listing?")).toBeTruthy();
    expect(
      screen.getByText(
        `“${DETAIL.title}” will be removed from the marketplace. This can't be undone.`,
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Keep listing" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Delete listing" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input) === `/api/listings/${SLUG}` &&
            init?.method === "DELETE",
        ),
      ).toBe(true),
    );
    // Success navigates to / — the detail unmounts (no route renders there).
    await waitFor(() => expect(screen.queryByText(DETAIL.title)).toBeNull());
  });

  it("keeps the listing rendered and mounts the destructive alert on delete failure", async () => {
    // The stub answers 500 with a parseable error wire shape — the alert
    // surfaces the server's message (parseApiError), not the fallback copy.
    mountDetail({ ...DETAIL, isOwner: true }, 200, 500);
    await screen.findByText(DETAIL.title);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Delete listing" }));
    await user.click(screen.getByRole("button", { name: "Delete listing" }));
    expect(await screen.findByText("Listing not found.")).toBeTruthy();
    // Never optimistic — the listing is still on the page.
    expect(screen.getByText(DETAIL.title)).toBeTruthy();
  });
});

describe("ListingDetailPage — 404 and error states", () => {
  it("renders the no-longer-available state with 'Back to feed' for a 404 slug", async () => {
    mountDetail(ERROR_BODY, 404);
    expect(
      await screen.findByText(
        "This listing is no longer available. It may have been deleted.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back to feed" })).toBeTruthy();
  });

  it("renders the destructive network alert with Try again on a non-404 failure", async () => {
    mountDetail(ERROR_BODY, 500);
    expect(
      await screen.findByText(
        "Can't reach the marketplace. Check your connection and try again.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("ListingDetailPage — view recording (DISC-07)", () => {
  it("records one snapshot per successful mount into the recently-viewed store", async () => {
    mountDetail();
    await screen.findByText(DETAIL.title);
    const items = useRecentlyViewed.getState().items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      slug: DETAIL.slug,
      title: DETAIL.title,
      price: DETAIL.price,
      hostel: "BH1",
      condition: "GOOD",
      coverPublicId: "listings/cover01",
    });
    expect(items[0]?.viewedAt).toBeGreaterThan(0);
  });

  it("never records on a 404 or a failed load", async () => {
    mountDetail(ERROR_BODY, 404);
    await screen.findByText(
      "This listing is no longer available. It may have been deleted.",
    );
    expect(useRecentlyViewed.getState().items).toEqual([]);
  });
});

describe("ListingDetailPage — more-from-seller strip (DISC-06)", () => {
  it("hides the strip when the embed is empty and renders it when populated", async () => {
    mountDetail();
    await screen.findByText(DETAIL.title);
    expect(screen.queryByText("More from this seller")).toBeNull();
    cleanup();
    mountDetail({
      ...DETAIL,
      moreFromSeller: [
        {
          slug: "cuddle-mattress-ef56ab78",
          title: "Cuddle mattress 6x3",
          price: 0,
          condition: "FAIR",
          negotiable: false,
          hostel: "GH",
          coverPublicId: null,
          createdAt: "2026-10-29T10:00:00.000Z",
        },
      ],
    });
    expect(await screen.findByText("More from this seller")).toBeTruthy();
    expect(screen.getByText("Cuddle mattress 6x3")).toBeTruthy();
    expect(screen.getByText("Free")).toBeTruthy();
  });
});
