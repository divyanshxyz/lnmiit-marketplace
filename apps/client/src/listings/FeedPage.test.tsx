import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useSearchParams } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderListings } from "../test/listings-ui";
import { useRecentlyViewed } from "../stores/recentlyViewed";
import { useSession } from "../stores/session";
import { FeedPage } from "./FeedPage";

// UI-SPEC S2 state contract, checkable: skeletons → cards, all empty/error states
// with verbatim copy, chip/price/param wiring (D-04), the my-hostel explainer
// (DISC-05), and load-more skeleton appending. Transport: apiFetch rides the
// stubbed global fetch (Phase 2 test idiom).

function jsonRes(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const CARD_A = {
  slug: "hero-sprint-pro-ab12cd34",
  title: "Hero Sprint pro cycle",
  price: 150000, // paise → ₹1,500
  condition: "GOOD",
  negotiable: true,
  hostel: "BH1",
  coverPublicId: null,
  createdAt: new Date().toISOString(), // "just now"
};

const CARD_B = {
  ...CARD_A,
  slug: "cuddle-mattress-ef56ab78",
  title: "Cuddle mattress 6x3",
  price: 0, // → "Free"
  condition: "FAIR",
  negotiable: false,
  hostel: "GH",
};

// Renders the URL-addressable filter state so tests can assert the D-04 contract
// (chip click -> param written; shared URL reproduces the view).
function SearchProbe() {
  const [params] = useSearchParams();
  return <p data-testid="search-probe">{params.toString()}</p>;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.setState({ status: "loading", user: null });
  useRecentlyViewed.setState({ items: [] });
  localStorage.clear();
});

describe("FeedPage — grid and loading states", () => {
  it("renders skeletons during first load, then grid cards from the stubbed feed", async () => {
    let resolveFeed!: (res: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolveFeed = resolve;
          }),
      ),
    );
    const { container } = renderListings(
      <>
        <FeedPage />
        <SearchProbe />
      </>,
      { route: "/", session: "anonymous" },
    );
    // Initial load: 8 skeleton cards in the real grid positions — never a
    // spinner-only page, never a flash of the empty state.
    expect(
      container.querySelectorAll('[data-slot="skeleton"]').length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText("No listings yet")).toBeNull();
    resolveFeed(jsonRes({ items: [CARD_A, CARD_B], nextCursor: null }));
    expect(await screen.findByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(screen.getByText("₹1,500")).toBeTruthy();
    expect(screen.getByText("Free")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(0);
  });

  it("Load more appends skeletons while the next page fetches, then the new cards", async () => {
    let resolveMore!: (res: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (String(input).includes("cursor=")) {
          return new Promise<Response>((resolve) => {
            resolveMore = resolve;
          });
        }
        return Promise.resolve(
          jsonRes({ items: [CARD_A], nextCursor: "cur-1" }),
        );
      }),
    );
    const user = userEvent.setup();
    const { container } = renderListings(<FeedPage />, {
      route: "/",
      session: "anonymous",
    });
    await screen.findByText("Hero Sprint pro cycle");
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(0);
    await user.click(screen.getByRole("button", { name: "Load more" }));
    const loading = screen.getByRole("button", {
      name: "Loading…",
    }) as HTMLButtonElement;
    expect(loading.disabled).toBe(true);
    expect(
      container.querySelectorAll('[data-slot="skeleton"]').length,
    ).toBeGreaterThan(0);
    resolveMore(jsonRes({ items: [CARD_B], nextCursor: null }));
    expect(await screen.findByText("Cuddle mattress 6x3")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(0);
    expect(screen.getByText("You've reached the end")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });
});

describe("FeedPage — empty and error states", () => {
  it("renders the campus empty state with the session-aware CTA", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes({ items: [], nextCursor: null })),
    );
    renderListings(<FeedPage />, { route: "/", session: "anonymous" });
    expect(await screen.findByText("No listings yet")).toBeTruthy();
    expect(
      screen.getByText(
        "The marketplace is just getting started. Be the first to post something in under a minute.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Sign in to post" }),
    ).toBeTruthy();
    cleanup();
    renderListings(<FeedPage />, { route: "/", session: "authenticated" });
    expect(await screen.findByText("No listings yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Post a listing" })).toBeTruthy();
  });

  it("renders the results-empty state for matching-nothing params and keeps the query header", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes({ items: [], nextCursor: null })),
    );
    const user = userEvent.setup();
    renderListings(
      <>
        <FeedPage />
        <SearchProbe />
      </>,
      { route: "/?q=zzz", session: "anonymous" },
    );
    expect(
      await screen.findByText("Nothing matches your filters"),
    ).toBeTruthy();
    expect(
      screen.getByText("Try fewer filters or different keywords."),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Clear all filters" }),
    ).toBeTruthy();
    // The search header keeps showing the query.
    expect(screen.getByText("Results for “zzz”")).toBeTruthy();
    // Clear all filters empties every param — the header goes with it.
    await user.click(screen.getByRole("button", { name: "Clear all filters" }));
    expect(screen.getByTestId("search-probe").textContent).toBe("");
    expect(screen.queryByText("Results for “zzz”")).toBeNull();
  });

  it("renders the destructive network alert with Try again on fetch failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );
    renderListings(<FeedPage />, { route: "/", session: "anonymous" });
    expect(
      await screen.findByText(
        "Can't reach the marketplace. Check your connection and try again.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("FeedPage — chip row and URL state (D-04)", () => {
  it("chip click writes the expected searchParam and rekeys the query", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) =>
      jsonRes({ items: [CARD_A], nextCursor: null }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderListings(
      <>
        <FeedPage />
        <SearchProbe />
      </>,
      { route: "/", session: "anonymous" },
    );
    await screen.findByText("Hero Sprint pro cycle");
    await user.click(screen.getByRole("button", { name: "Cycles" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes("category=CYCLES"),
        ),
      ).toBe(true),
    );
    expect(screen.getByTestId("search-probe").textContent).toContain(
      "category=CYCLES",
    );
  });

  it("the active price chip label is pinned — apply min 200 / max 1500 reads ₹200–₹1,500", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) =>
      jsonRes({ items: [CARD_A], nextCursor: null }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderListings(
      <>
        <FeedPage />
        <SearchProbe />
      </>,
      { route: "/", session: "anonymous" },
    );
    await screen.findByText("Hero Sprint pro cycle");
    await user.click(screen.getByRole("button", { name: "Price" }));
    await user.type(screen.getByLabelText("Min"), "200");
    await user.type(screen.getByLabelText("Max"), "1500");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    // Pinned label guards the rupee→paise conversion in the label path (a direct
    // formatPrice call on the rupee number is off by 100x).
    expect(
      await screen.findByRole("button", { name: "₹200–₹1,500" }),
    ).toBeTruthy();
    const probe = screen.getByTestId("search-probe").textContent ?? "";
    expect(probe).toContain("min=200");
    expect(probe).toContain("max=1500");
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input]) =>
            String(input).includes("min=200") &&
            String(input).includes("max=1500"),
        ),
      ).toBe(true),
    );
  });

  it("commits q only at >=2 trimmed chars after the 300ms debounce", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) =>
      jsonRes({ items: [CARD_A], nextCursor: null }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderListings(
      <>
        <FeedPage />
        <SearchProbe />
      </>,
      { route: "/", session: "anonymous" },
    );
    await screen.findByText("Hero Sprint pro cycle");
    const input = screen.getByLabelText("Search listings");
    // A 1-char trimmed input never reaches the API — q is cleared entirely.
    await user.type(input, "c");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(screen.getByTestId("search-probe").textContent).not.toContain("q=");
    expect(
      fetchMock.mock.calls.every(([input]) => !String(input).includes("q=c")),
    ).toBe(true);
    // Two committed chars reach the API after the debounce.
    await user.type(input, "y");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(screen.getByTestId("search-probe").textContent).toContain("q=cy");
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) => String(input).includes("q=cy")),
      ).toBe(true),
    );
  });
});

describe("FeedPage — my-hostel explainer (DISC-05)", () => {
  it("appears for an authenticated member with a hostel and disappears when a chip activates", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) =>
      jsonRes({ items: [CARD_A], nextCursor: null }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderListings(<FeedPage />, { route: "/", session: "authenticated" });
    expect(
      await screen.findByText("Listings from your hostel (BH1) appear first."),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cycles" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes("category=CYCLES"),
        ),
      ).toBe(true),
    );
    expect(
      screen.queryByText("Listings from your hostel (BH1) appear first."),
    ).toBeNull();
  });

  it("is hidden for anonymous visitors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes({ items: [CARD_A], nextCursor: null })),
    );
    renderListings(<FeedPage />, { route: "/", session: "anonymous" });
    await screen.findByText("Hero Sprint pro cycle");
    expect(screen.queryByText(/Listings from your hostel/)).toBeNull();
  });
});

describe("FeedPage — recently-viewed strip (DISC-07)", () => {
  it("renders the strip from the client store between the explainer and the grid, and nothing at zero", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes({ items: [CARD_A], nextCursor: null })),
    );
    renderListings(<FeedPage />, { route: "/", session: "anonymous" });
    await screen.findByText("Hero Sprint pro cycle");
    // Zero views: the strip is entirely absent — no heading, no placeholder.
    expect(screen.queryByText("Recently viewed")).toBeNull();
    // Detail views accumulate -> the strip renders from the store snapshot
    // (client-side only; no network call backs this).
    act(() => {
      useRecentlyViewed.getState().recordView({
        slug: CARD_B.slug,
        title: CARD_B.title,
        price: CARD_B.price,
        // The file's card fixtures are untyped literals; the store's snapshot
        // contract narrows hostel/condition to the shared enum unions.
        hostel: CARD_B.hostel as "GH",
        condition: CARD_B.condition as "FAIR",
        coverPublicId: null,
      });
    });
    expect(screen.getByText("Recently viewed")).toBeTruthy();
    expect(screen.getByText("Cuddle mattress 6x3")).toBeTruthy();
  });
});
