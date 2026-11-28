import { onlineManager } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useSearchParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderListings, SESSION_USER } from "../test/listings-ui";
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

  it("the first-load skeleton mirrors the re-anatomized card — default-size Card, cover square, price/title/meta bars in the spec widths (10-UI-SPEC §3)", async () => {
    // Never-resolving fetch holds the first-load skeleton up for inspection.
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    const { container } = renderListings(<FeedPage />, {
      route: "/",
      session: "anonymous",
    });
    const cards = container.querySelectorAll('[data-slot="card"]');
    expect(cards.length).toBe(8);
    // Default-size card (16px --card-spacing) — the retired size="sm" rides a
    // data-size attribute, so the mirror is provable at the class level.
    for (const card of cards) {
      expect(card.getAttribute("data-size")).toBe("default");
    }
    // 8 covers + 3 body bars per card, in the card's order: price h-5 w-1/3
    // (gazette bake — mirrors the 20px price rung), title h-4 w-3/4, meta
    // h-3 w-1/2 (jsdom class list IS the contract).
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(
      32,
    );
    const bars = [...cards[0]!.querySelectorAll('[data-slot="skeleton"]')].map(
      (bar) => bar.className,
    );
    expect(bars[0]).toContain("aspect-square"); // cover square
    expect(bars[1]).toContain("h-5");
    expect(bars[1]).toContain("w-1/3"); // price
    expect(bars[2]).toContain("h-4");
    expect(bars[2]).toContain("w-3/4"); // title
    expect(bars[3]).toContain("h-3");
    expect(bars[3]).toContain("w-1/2"); // meta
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

  it("renders the results-empty state with the echo heading for the committed query and keeps the query header (19-05 re-pin — the heading string moved onto the echo)", async () => {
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
    // 19-05: with a committed q the filtered-empty heading echoes the ACTIVE
    // filter (the static fallback string moved onto the none-of-three fallback
    // case) — re-pinned, never deleted.
    expect(await screen.findByText("No results for “zzz”")).toBeTruthy();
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

  it("renders the page-scope ErrorState with Try again on fetch failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );
    const { container } = renderListings(<FeedPage />, {
      route: "/",
      session: "anonymous",
    });
    // 10-UI-SPEC re-house: NETWORK_ERROR_COPY split into cause + next step,
    // rendered by the ErrorState geometry (data-slot="error-state") — the
    // row-level favorites-snapshot Alert below keeps the combined constant.
    expect(await screen.findByText("Can't reach the marketplace")).toBeTruthy();
    expect(
      screen.getByText("Check your connection and try again."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(container.querySelector('[data-slot="error-state"]')).toBeTruthy();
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

  it("active filter chips ride the accent fill while inactive chips stay outline (10-UI-SPEC §2)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes({ items: [CARD_A], nextCursor: null })),
    );
    const user = userEvent.setup();
    renderListings(<FeedPage />, { route: "/", session: "anonymous" });
    await screen.findByText("Hero Sprint pro cycle");
    // Inactive chip: outline variant — no accent fill on the class list
    // (jsdom performs no layout — the class list IS the contract).
    const cycles = screen.getByRole("button", { name: "Cycles" });
    expect(cycles.className).not.toContain("bg-primary");
    expect(cycles.getAttribute("aria-pressed")).toBe("false");
    await user.click(cycles);
    // Active chip: the accent fill (bg-primary) with aria-pressed preserved —
    // the 09 accent list's "active filter-chip fill" realized (UI-05).
    const active = screen.getByRole("button", { name: "Cycles" });
    expect(active.className).toContain("bg-primary");
    expect(active.getAttribute("aria-pressed")).toBe("true");
    // A sibling category chip stays outline.
    expect(
      screen.getByRole("button", { name: "Textbooks" }).className,
    ).not.toContain("bg-primary");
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

  // 5153dfc shipped the filter-row a11y semantics with no pins — this test
  // closes the gap: named facet groups, the mobile summary's active count, and
  // Escape-clear (a URL-writing behavior on the D-04 surface).
  it("names the facet clusters as groups, announces the active count on the mobile summary, and Escape in the search field clears the committed q", async () => {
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
    // The three refinement clusters expose role=group with their aria-labels.
    expect(
      screen.getByRole("group", { name: "Category filters" }),
    ).toBeTruthy();
    expect(screen.getByRole("group", { name: "Hostel filters" })).toBeTruthy();
    expect(
      screen.getByRole("group", { name: "Condition filters" }),
    ).toBeTruthy();
    // Mobile summary: plain accessible name at zero facets…
    expect(screen.getByRole("button", { name: "Filters" })).toBeTruthy();
    // …and "Filters, N active" once a REFINEMENT facet activates (the summary
    // counts hostel/condition/price, not the Tier-1 category strip) — the count
    // is announced, not just the visible badge glyph.
    await user.click(screen.getByRole("button", { name: "BH1" }));
    expect(
      screen.getByRole("button", { name: "Filters, 1 active" }),
    ).toBeTruthy();
    // Escape inside the search field clears the committed query IMMEDIATELY —
    // no debounce wait — removing q from the URL and emptying the input.
    const input = screen.getByLabelText("Search listings");
    await user.type(input, "cy");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(screen.getByTestId("search-probe").textContent).toContain("q=cy");
    await user.type(input, "{Escape}");
    expect(screen.getByTestId("search-probe").textContent).not.toContain("q=");
    expect((input as HTMLInputElement).value).toBe("");
  });
});

describe("FeedPage — my-hostel explainer (DISC-05)", () => {
  it("appears for an authenticated member with a hostel and disappears when a chip activates", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      // 04-05: an authenticated session also fetches the favorites snapshot.
      if (path === "/api/favorites/ids") return jsonRes({ slugs: [] });
      return jsonRes({ items: [CARD_A], nextCursor: null });
    });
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

// 04-05 favorites (FAV-01): hearts on feed cards — optimistic toggle with the
// ids snapshot, visitor/needs-profile routing per the Phase 3 D-03 rules, and
// the snapshot-failure Alert that never breaks the grid (E2).
describe("FeedPage — hearts (04-05, FAV-01)", () => {
  it("heart tap fires the optimistic toggle: POST lands, saved state shows in flight, disabled until settled", async () => {
    let resolvePost: (res: Response) => void = () => {};
    const deferredPost = new Promise<Response>((resolve) => {
      resolvePost = resolve;
    });
    // Stateful ids snapshot: after the POST settles + invalidation refetch, the
    // server-side saved set contains the slug, so the heart STAYS checked.
    const savedSlugs = new Set<string>();
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path === "/api/favorites/ids") {
          return jsonRes({ slugs: [...savedSlugs] });
        }
        if (path === "/api/listings") {
          return jsonRes({ items: [CARD_A], nextCursor: null });
        }
        if (
          path === `/api/favorites/${CARD_A.slug}` &&
          init?.method === "POST"
        ) {
          return deferredPost.then(() => {
            savedSlugs.add(CARD_A.slug);
            return jsonRes({ ok: true });
          });
        }
        return jsonRes({}, 404);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    renderListings(<FeedPage />, { route: "/", session: "authenticated" });
    const heart = await screen.findByRole("button", {
      name: "Save Hero Sprint pro cycle",
    });
    expect(heart.getAttribute("aria-pressed")).toBe("false");
    await userEvent.click(heart);
    // Optimistic: aria-pressed flips while the POST is still in flight, and the
    // tapped heart aria-disables — no double-toggle (E14; the harden re-pin
    // swaps native disabled for aria-disabled + the onClick gate).
    const pressed = await screen.findByRole("button", {
      name: "Remove Hero Sprint pro cycle from saved",
    });
    expect(pressed.getAttribute("aria-pressed")).toBe("true");
    expect(pressed.getAttribute("aria-disabled")).toBe("true");
    // The gate is behavioral now, not the native attr: a second tap mid-flight
    // fires NO further POST.
    await userEvent.click(pressed);
    expect(
      fetchMock.mock.calls.filter(
        ([input, init]) =>
          String(input) === `/api/favorites/${CARD_A.slug}` &&
          init?.method === "POST",
      ),
    ).toHaveLength(1);
    resolvePost(jsonRes({ ok: true }));
    await waitFor(() =>
      expect(pressed.getAttribute("aria-disabled")).toBe("false"),
    );
    // The settle invalidation refetched server truth — still saved.
    expect(
      screen.getByRole("button", {
        name: "Remove Hero Sprint pro cycle from saved",
      }),
    ).toBeTruthy();
  });

  it("a visitor heart tap navigates to /auth (Phase 3 D-03 rule)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === "/api/listings") {
          return jsonRes({ items: [CARD_A], nextCursor: null });
        }
        return jsonRes({}, 404);
      }),
    );
    renderListings(
      <Routes>
        <Route path="/" element={<FeedPage />} />
        <Route path="/auth" element={<p data-testid="auth-probe">auth</p>} />
      </Routes>,
      { route: "/", session: "anonymous" },
    );
    const heart = await screen.findByRole("button", {
      name: "Save Hero Sprint pro cycle",
    });
    // Visitors keep tappable hearts (the ids query never fetches for them).
    expect((heart as HTMLButtonElement).disabled).toBe(false);
    await userEvent.click(heart);
    expect(await screen.findByTestId("auth-probe")).toBeTruthy();
  });

  it("a needs-profile heart tap navigates to /auth/profile (the RequireAuth target rule)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === "/api/listings") {
          return jsonRes({ items: [CARD_A], nextCursor: null });
        }
        return jsonRes({}, 404);
      }),
    );
    renderListings(
      <Routes>
        <Route path="/" element={<FeedPage />} />
        <Route
          path="/auth/profile"
          element={<p data-testid="profile-probe">profile</p>}
        />
      </Routes>,
      { route: "/", session: "anonymous" },
    );
    // The harness knows three statuses; force needs-profile on the store — the
    // page re-renders from its subscription.
    useSession.setState({ status: "needs-profile", user: SESSION_USER });
    const heart = await screen.findByRole("button", {
      name: "Save Hero Sprint pro cycle",
    });
    await userEvent.click(heart);
    expect(await screen.findByTestId("profile-probe")).toBeTruthy();
  });

  it("mounts the snapshot-failure Alert above an unaffected grid and disables hearts (E2)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const path = String(input);
        if (path === "/api/favorites/ids") {
          return jsonRes({ error: { code: "INTERNAL", message: "boom" } }, 500);
        }
        if (path === "/api/listings") {
          return jsonRes({ items: [CARD_A], nextCursor: null });
        }
        return jsonRes({}, 404);
      }),
    );
    renderListings(<FeedPage />, { route: "/", session: "authenticated" });
    expect(
      await screen.findByText(
        "Can't reach the marketplace. Check your connection and try again.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    // The grid itself is unaffected; hearts render unsaved + disabled.
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
    const heart = screen.getByRole("button", {
      name: "Save Hero Sprint pro cycle",
    }) as HTMLButtonElement;
    // Hardened gate re-pin: aria-disabled (discoverable), not native disabled.
    expect(heart.getAttribute("aria-disabled")).toBe("true");
    expect(heart.getAttribute("aria-pressed")).toBe("false");
  });

  it("flipping to anonymous drops the cached saved state — hearts render unsaved (04-review M-02)", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/favorites/ids")
        return jsonRes({ slugs: [CARD_A.slug] });
      if (path === "/api/listings") {
        return jsonRes({ items: [CARD_A], nextCursor: null });
      }
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderListings(<FeedPage />, { route: "/", session: "authenticated" });
    // A's snapshot arrived: the heart renders saved.
    expect(
      await screen.findByRole("button", {
        name: "Remove Hero Sprint pro cycle from saved",
      }),
    ).toBeTruthy();
    // Logout flips the store in place — the cached snapshot must NOT keep
    // rendering (the disabled anonymous query would never refetch over it, so
    // filled hearts would persist for the whole anonymous session otherwise).
    act(() => {
      useSession.setState({ status: "anonymous", user: null });
    });
    const heart = screen.getByRole("button", {
      name: "Save Hero Sprint pro cycle",
    });
    expect(heart.getAttribute("aria-pressed")).toBe("false");
    // No new favorites fetch fired for the anonymous identity.
    expect(
      fetchMock.mock.calls.filter(
        ([input]) => String(input) === "/api/favorites/ids",
      ),
    ).toHaveLength(1);
  });

  it("a different account never sees the previous account's cached saved slugs (04-review M-02)", async () => {
    let idsCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/favorites/ids") {
        idsCalls += 1;
        // User A's snapshot carries the saved slug; every later identity's is
        // empty — so any rendered saved state after the switch is cached bleed.
        return jsonRes({ slugs: idsCalls === 1 ? [CARD_A.slug] : [] });
      }
      if (path === "/api/listings") {
        return jsonRes({ items: [CARD_A], nextCursor: null });
      }
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderListings(<FeedPage />, { route: "/", session: "authenticated" });
    expect(
      await screen.findByRole("button", {
        name: "Remove Hero Sprint pro cycle from saved",
      }),
    ).toBeTruthy();
    // User B signs in on the same browser within the staleTime window: B's
    // first render must show B's own (empty) snapshot — never a flash of A's
    // cached slugs — and B's identity-keyed snapshot must fetch server truth.
    act(() => {
      useSession.setState({
        status: "authenticated",
        user: { ...SESSION_USER, id: "u2" },
      });
    });
    const heart = screen.getByRole("button", {
      name: "Save Hero Sprint pro cycle",
    });
    expect(heart.getAttribute("aria-pressed")).toBe("false");
    await waitFor(() => expect(idsCalls).toBe(2));
  });
});

// MOTION-03 keepPreviousData swap behavior (19-01): the ONE sanctioned
// data-layer change — param swaps swap data in place (no skeleton flash, no
// empty-state flash between swap and result), skeletons show only on first
// load / never-seen keys on a fresh cache. Assertions key on skeleton DOM
// presence (isPending semantics), never isLoading; no isPlaceholderData-keyed
// UI is asserted — the flag's UI contract is silence.
describe("FeedPage — keepPreviousData swap behavior (MOTION-03)", () => {
  it("renders the previous grid through a committed param swap — no skeleton flash, no empty-state flash — then swaps the new dataset in", async () => {
    // Two responses for TWO keys: the default key answers instantly; the
    // CYCLES variant is HELD so the mid-swap render is assertable
    // deterministically.
    let resolveCycles!: (res: Response) => void;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      if (String(input).includes("category=CYCLES")) {
        return new Promise<Response>((resolve) => {
          resolveCycles = resolve;
        });
      }
      return Promise.resolve(jsonRes({ items: [CARD_A], nextCursor: null }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    const { container } = renderListings(<FeedPage />, {
      route: "/",
      session: "anonymous",
    });
    await screen.findByText("Hero Sprint pro cycle");
    // The key swap commits through the REAL affordance: the Cycles chip click
    // (never by poking the cache).
    await user.click(screen.getByRole("button", { name: "Cycles" }));
    // Mid-swap (the CYCLES fetch is in flight and held): the previous grid
    // still renders — zero SkeletonCard elements, zero empty-state elements
    // (both absence assertions explicit).
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(0);
    expect(container.querySelector('[data-slot="empty-state"]')).toBeNull();
    expect(screen.queryByText("Nothing matches your filters")).toBeNull();
    expect(screen.queryByText("No listings yet")).toBeNull();
    // The new first page lands -> the swap completes in place.
    resolveCycles(jsonRes({ items: [CARD_B], nextCursor: null }));
    expect(await screen.findByText("Cuddle mattress 6x3")).toBeTruthy();
    expect(screen.queryByText("Hero Sprint pro cycle")).toBeNull();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(0);
    expect(container.querySelector('[data-slot="empty-state"]')).toBeNull();
  });

  it("renders skeletons on a first load of a never-seen key on a fresh cache — once — then data", async () => {
    let resolveTextbooks!: (res: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolveTextbooks = resolve;
          }),
      ),
    );
    // Fresh cache (the harness mounts a new QueryClient per render): the
    // TEXTBOOKS key has never been seen and nothing previous exists to hold
    // as placeholder — the first load legitimately skeletons once.
    const { container } = renderListings(<FeedPage />, {
      route: "/?category=TEXTBOOKS",
      session: "anonymous",
    });
    expect(
      container.querySelectorAll('[data-slot="skeleton"]').length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText("Cuddle mattress 6x3")).toBeNull();
    expect(screen.queryByText("No listings yet")).toBeNull();
    resolveTextbooks(jsonRes({ items: [CARD_B], nextCursor: null }));
    expect(await screen.findByText("Cuddle mattress 6x3")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(0);
  });
});

// STATES-03 stale-data label (19-03): the byte-locked muted "Offline — showing
// saved data" row at the data-region top while offline AND the feed query
// holds rendered data (isSuccess) — ONE mount covering ALL success
// sub-branches (grid, filtered empty, campus empty; a saved empty result is
// still saved data), never over skeletons/errors, clearing the moment
// connectivity returns. The offline seam is onlineManager.setOnline — the ONE
// source (19-02's useIsOffline); hygiene resets with setOnline(true) in both
// hooks so offline state never leaks across tests. Choreography note: a query
// mounted while ALREADY offline with no cache pauses (networkMode 'online')
// and holds skeletons, so every presence pin renders data online FIRST, then
// flips the manager — the network-dropped-mid-session path the label exists
// for.
describe("FeedPage — offline stale-data label (19-03, STATES-03)", () => {
  const OFFLINE_LABEL = "Offline — showing saved data";

  beforeEach(() => {
    onlineManager.setOnline(true);
  });

  afterEach(() => {
    cleanup();
    onlineManager.setOnline(true);
  });

  it("shows the byte-locked label above the grid while offline with rendered data, absent while online", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes({ items: [CARD_A], nextCursor: null })),
    );
    const { container } = renderListings(<FeedPage />, {
      route: "/",
      session: "anonymous",
    });
    expect(await screen.findByText("Hero Sprint pro cycle")).toBeTruthy();
    // Online: absent (fresh data needs no stale-data truth).
    expect(screen.queryByText(OFFLINE_LABEL)).toBeNull();
    act(() => {
      onlineManager.setOnline(false);
    });
    const label = screen.getByText(OFFLINE_LABEL);
    expect(label.getAttribute("role")).toBe("status");
    expect(label.className).toContain("text-sm");
    expect(label.className).toContain("text-muted-foreground");
    // The 14px label rung — never text-xs (the type scale gains no fifth size).
    expect(label.className).not.toContain("text-xs");
    // ONE mount ABOVE the success content — the label precedes the grid.
    const gridTitle = screen.getByText("Hero Sprint pro cycle");
    expect(
      label.compareDocumentPosition(gridTitle) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(container.querySelector('[data-slot="empty-state"]')).toBeNull();
  });

  it("covers the filtered-empty sub-branch — the label rides above the no-results EmptyState while offline (19-05 re-pin — the q=zzz heading is now the echo)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes({ items: [], nextCursor: null })),
    );
    renderListings(<FeedPage />, {
      route: "/?q=zzz",
      session: "anonymous",
    });
    expect(await screen.findByText("No results for “zzz”")).toBeTruthy();
    act(() => {
      onlineManager.setOnline(false);
    });
    const label = screen.getByText(OFFLINE_LABEL);
    expect(label.getAttribute("role")).toBe("status");
    expect(label.className).toContain("text-sm");
    expect(label.className).toContain("text-muted-foreground");
    // A saved empty result is still saved data — the label precedes it.
    const emptyHeading = screen.getByText("No results for “zzz”");
    expect(
      label.compareDocumentPosition(emptyHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Clear all filters" }),
    ).toBeTruthy();
  });

  it("covers the campus-empty sub-branch — the label rides above the first-run EmptyState while offline", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes({ items: [], nextCursor: null })),
    );
    renderListings(<FeedPage />, {
      route: "/",
      session: "anonymous",
    });
    expect(await screen.findByText("No listings yet")).toBeTruthy();
    act(() => {
      onlineManager.setOnline(false);
    });
    const label = screen.getByText(OFFLINE_LABEL);
    expect(label.getAttribute("role")).toBe("status");
    expect(label.className).toContain("text-sm");
    expect(label.className).toContain("text-muted-foreground");
    const emptyHeading = screen.getByText("No listings yet");
    expect(
      label.compareDocumentPosition(emptyHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Sign in to post" }),
    ).toBeTruthy();
  });

  it("never renders over skeletons — the label is absent while the first load is held offline (isPending)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    const { container } = renderListings(<FeedPage />, {
      route: "/",
      session: "anonymous",
    });
    expect(
      container.querySelectorAll('[data-slot="skeleton"]').length,
    ).toBeGreaterThan(0);
    act(() => {
      onlineManager.setOnline(false);
    });
    // The paused first load keeps the skeletons; the isSuccess gate holds.
    expect(
      container.querySelectorAll('[data-slot="skeleton"]').length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(OFFLINE_LABEL)).toBeNull();
  });

  it("never renders over the error branch — the label is absent while offline after a failed fetch", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );
    const { container } = renderListings(<FeedPage />, {
      route: "/",
      session: "anonymous",
    });
    expect(await screen.findByText("Can't reach the marketplace")).toBeTruthy();
    expect(container.querySelector('[data-slot="error-state"]')).toBeTruthy();
    act(() => {
      onlineManager.setOnline(false);
    });
    expect(screen.queryByText(OFFLINE_LABEL)).toBeNull();
    expect(container.querySelector('[data-slot="error-state"]')).toBeTruthy();
  });

  it("clears the moment connectivity returns — setOnline(true) drops the label while the grid stays", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes({ items: [CARD_A], nextCursor: null })),
    );
    renderListings(<FeedPage />, {
      route: "/",
      session: "anonymous",
    });
    expect(await screen.findByText("Hero Sprint pro cycle")).toBeTruthy();
    act(() => {
      onlineManager.setOnline(false);
    });
    expect(screen.getByText(OFFLINE_LABEL)).toBeTruthy();
    act(() => {
      onlineManager.setOnline(true);
    });
    expect(screen.queryByText(OFFLINE_LABEL)).toBeNull();
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
  });
});

// STATES-01 feed no-results echo (19-05): the filtered-empty heading echoes the
// ACTIVE filters — composed at render from the ALREADY-PARSED filter state in
// the fixed order query → hostel → category (curly quotes U+201C/U+201D on the
// query, em dash U+2014 before the category label from the shared
// CATEGORY_LABELS map, hostel values raw), falling back to the byte-identical
// "Nothing matches your filters" when NONE of the three echo axes is set
// (condition/price-only filters included). Every pin drives the REAL filter
// affordances (the debounced search commit + chip toggles) — the same path
// that keys the query, never by poking searchParams directly. Heading pins
// assert scalar textContent (the 17-02 lesson: a bare AssertionError, no
// getBy* prettyDOM dump in RED evidence). The EmptyState geometry rides
// byte-identical: locked body, exactly ONE recovery CTA; NO illustration on
// no-results — the STATES-05 budget is the first-run feed only.
describe("FeedPage — no-results echo (19-05, STATES-01)", () => {
  const EMPTY_LIST = { items: [], nextCursor: null };

  // Scalar empty-heading read: waits for the empty-state slot to render, then
  // returns its h2 textContent for a bare toBe pin.
  async function emptyHeadingText(
    container: HTMLElement,
  ): Promise<string | null> {
    let heading: string | null = null;
    await waitFor(() => {
      heading =
        container.querySelector('[data-slot="empty-state"] h2')?.textContent ??
        null;
      expect(heading).not.toBeNull();
    });
    return heading;
  }

  it("echoes the committed query — heading exactly: No results for “kettle”", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes(EMPTY_LIST)),
    );
    const user = userEvent.setup();
    const { container } = renderListings(
      <>
        <FeedPage />
        <SearchProbe />
      </>,
      { route: "/", session: "anonymous" },
    );
    // Drive the REAL search affordance: type, wait out the 300ms debounce, the
    // committed q rekeys the query (>=2 trimmed chars) → filtered empty.
    await user.type(screen.getByLabelText("Search listings"), "kettle");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(screen.getByTestId("search-probe").textContent).toContain(
      "q=kettle",
    );
    expect(await emptyHeadingText(container)).toBe("No results for “kettle”");
  });

  it("echoes the hostel chip — heading exactly: No results in BH1 (hostel values render raw)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes(EMPTY_LIST)),
    );
    const user = userEvent.setup();
    const { container } = renderListings(<FeedPage />, {
      route: "/",
      session: "anonymous",
    });
    await user.click(screen.getByRole("button", { name: "BH1" }));
    expect(await emptyHeadingText(container)).toBe("No results in BH1");
  });

  it("echoes the category chip through the shared label — heading exactly: No results — Textbooks", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes(EMPTY_LIST)),
    );
    const user = userEvent.setup();
    const { container } = renderListings(<FeedPage />, {
      route: "/",
      session: "anonymous",
    });
    await user.click(screen.getByRole("button", { name: "Textbooks" }));
    expect(await emptyHeadingText(container)).toBe("No results — Textbooks");
  });

  it("composes all three axes in the FIXED order query → hostel → category regardless of activation order — heading exactly: No results for “kettle” in BH1 — Textbooks", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes(EMPTY_LIST)),
    );
    const user = userEvent.setup();
    const { container } = renderListings(<FeedPage />, {
      route: "/",
      session: "anonymous",
    });
    await user.type(screen.getByLabelText("Search listings"), "kettle");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    // Category activates BEFORE hostel — the builder, not the click order,
    // owns the fixed echo order.
    await user.click(screen.getByRole("button", { name: "Textbooks" }));
    await user.click(screen.getByRole("button", { name: "BH1" }));
    expect(await emptyHeadingText(container)).toBe(
      "No results for “kettle” in BH1 — Textbooks",
    );
  });

  it("keeps the byte-identical fallback when none of the three echo axes is set — condition-only filter renders: Nothing matches your filters", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes(EMPTY_LIST)),
    );
    const user = userEvent.setup();
    const { container } = renderListings(<FeedPage />, {
      route: "/",
      session: "anonymous",
    });
    // A condition chip puts the feed in filtered mode (hasAnyParam) without
    // setting any of the three echo axes — the fallback heading holds.
    await user.click(screen.getByRole("button", { name: "New" }));
    expect(await emptyHeadingText(container)).toBe(
      "Nothing matches your filters",
    );
  });

  it("renders exactly ONE recovery CTA on a filtered empty — the outline Clear all filters — above the byte-locked body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes(EMPTY_LIST)),
    );
    const user = userEvent.setup();
    const { container } = renderListings(<FeedPage />, {
      route: "/",
      session: "anonymous",
    });
    await user.type(screen.getByLabelText("Search listings"), "kettle");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    const empty = await waitFor(() => {
      const node = container.querySelector('[data-slot="empty-state"]');
      expect(node).not.toBeNull();
      return node;
    });
    const buttons = empty?.querySelectorAll("button") ?? [];
    expect(buttons.length).toBe(1);
    expect(buttons[0]?.textContent).toBe("Clear all filters");
    // Outline variant — no accent fill on the class list (the 10-UI-SPEC idiom).
    expect(buttons[0]?.className).not.toContain("bg-primary");
    // No second CTA and no browse link ride the filtered empty.
    expect(empty?.querySelector("a")).toBeNull();
    expect(empty?.querySelector("p")?.textContent).toBe(
      "Try fewer filters or different keywords.",
    );
  });

  it("mounts FirstRunFeedIllustration on the campus-empty branch above the byte-identical copy (illustration 3 of 3)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes(EMPTY_LIST)),
    );
    const { container } = renderListings(<FeedPage />, {
      route: "/",
      session: "anonymous",
    });
    const empty = await waitFor(() => {
      const node = container.querySelector('[data-slot="empty-state"]');
      expect(node).not.toBeNull();
      return node;
    });
    // The illustration renders as the FIRST child of the EmptyState — the
    // 19-04 slot contract (illustration → heading → body → action).
    const svg = empty?.firstElementChild;
    expect(svg?.tagName).toBe("svg");
    expect(svg?.getAttribute("viewBox")).toBe("0 0 120 96");
    expect(svg?.getAttribute("class")).toContain("h-32");
    // The copy and the session-branch CTA stay byte-identical.
    expect(empty?.querySelector("h2")?.textContent).toBe("No listings yet");
    expect(
      screen.getByRole("button", { name: "Sign in to post" }),
    ).toBeTruthy();
    cleanup();
    const second = renderListings(<FeedPage />, {
      route: "/",
      session: "authenticated",
    });
    expect(await screen.findByText("No listings yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Post a listing" })).toBeTruthy();
    expect(
      second.container.querySelector('[data-slot="empty-state"]')
        ?.firstElementChild?.tagName,
    ).toBe("svg");
  });

  it("renders NO illustration on the no-results empty — the illustration budget is the first-run feed only", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes(EMPTY_LIST)),
    );
    const user = userEvent.setup();
    const { container } = renderListings(<FeedPage />, {
      route: "/",
      session: "anonymous",
    });
    await user.type(screen.getByLabelText("Search listings"), "kettle");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    const empty = await waitFor(() => {
      const node = container.querySelector('[data-slot="empty-state"]');
      expect(node).not.toBeNull();
      return node;
    });
    expect(empty?.querySelector("svg")).toBeNull();
    expect(empty?.querySelector("h2")?.textContent).toBe(
      "No results for “kettle”",
    );
  });
});

// WR-02 wrap guard (19 fix leg): the URL-carried q is the ONE filter axis with
// NO parser bound (T-03-08 whitelists category/hostel/condition/min/max — q
// got none), so a hand-edited `/?q=<unbounded text>` flows raw into the echo
// heading; the typed-input ≤100 cap never sees it. A long UNBROKEN value
// cannot wrap at spaces and would force horizontal overflow inside the
// EmptyState geometry — the echo h2 carries break-words so it wraps instead.
// jsdom performs no layout, so the class list IS the contract (the
// App.test.tsx house rule); the value rides the initial URL — the exact trust
// boundary the typed-input cap does not cover.
describe("FeedPage — no-results echo wrap guard (WR-02)", () => {
  it("renders the echo h2 with break-words for a long unbroken URL-carried q", async () => {
    const longQ = "q".repeat(120);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes({ items: [], nextCursor: null })),
    );
    const { container } = renderListings(<FeedPage />, {
      route: `/?q=${longQ}`,
      session: "anonymous",
    });
    // Both-phase wait: the empty-state slot renders in BOTH the old and new
    // structures; the scalar className assertion carries the RED (the 19-05
    // wait discipline — no waitFor on a condition only one structure has).
    const empty = await waitFor(() => {
      const node = container.querySelector('[data-slot="empty-state"]');
      expect(node).not.toBeNull();
      return node;
    });
    // The echo really carries the unbounded URL text (no truncation either
    // way) — the wrap guard is the class, not a length cap.
    const h2 = empty?.querySelector("h2");
    expect(h2?.textContent).toContain(longQ);
    expect(h2?.className).toContain("break-words");
  });
});

// 20-01 Task 2 (MOTION-01): the two quiet-link Buttons follow the UI-SPEC row
// LITERALLY — the consumer className carries transition-colors + the token
// duration/ease. Pitfall-1 consequence (documented, decided): the consumer
// transition class narrows the re-pinned base property list on these ghost
// buttons, so their 1px press snaps (hover color step still animates).
// Additive pin; zero existing assertions touched.
describe("FeedPage — MOTION-01 quiet-link Button consumer classes (20-01)", () => {
  it("the Clear all buttons carry the consumer color-step classes at the token duration", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes({ items: [], nextCursor: null })),
    );
    renderListings(
      <>
        <FeedPage />
        <SearchProbe />
      </>,
      { route: "/?q=zzz", session: "anonymous" },
    );
    await screen.findByText("No results for “zzz”");
    // Exact name: the plan's two ghost quiet links read "Clear all"; the
    // EmptyState's outline recovery CTA ("Clear all filters") is a different
    // surface outside the MOTION-01 quiet-link rows.
    const buttons = screen.getAllByRole("button", { name: "Clear all" });
    expect(buttons.length).toBe(2);
    for (const button of buttons) {
      expect(button.className).toContain("text-muted-foreground");
      expect(button.className).toContain("transition-colors");
      expect(button.className).toContain("duration-(--motion-fast)");
      expect(button.className).toContain("ease-(--ease-standard)");
    }
  });
});

// Nyquist gap closure (phase-close audit): the 21-01 title-mechanism row's
// FeedPage-scoped pin. The through-App pin (App.test.tsx /browse cold boot)
// covers the shell-competition behavior; this additive pin proves the page
// itself assigns the feed title on mount via useDocumentTitle, independent
// of the shell. Additive describe; zero existing assertions touched.
describe("FeedPage — document title (21-01 LAND-07)", () => {
  it("the feed page assigns its document title on mount (the useDocumentTitle mechanism)", async () => {
    // jsdom persists document.title across cases — reset so this pin observes
    // the hook's assignment, not a previous case's value.
    document.title = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes({ items: [], nextCursor: null })),
    );
    renderListings(<FeedPage />, { route: "/", session: "anonymous" });
    // The passive effect has committed once the first settled state renders.
    expect(await screen.findByText("No listings yet")).toBeTruthy();
    expect(document.title).toBe("Browse listings — LNMIIT Marketplace");
  });
});
