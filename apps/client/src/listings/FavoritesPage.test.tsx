import { onlineManager } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderListings, SESSION_USER } from "../test/listings-ui";
import { useSession } from "../stores/session";
import { FavoritesPage } from "./FavoritesPage";

// S6 saved-items state contract (FAV-02, 04-05), checkable: pending -> 8
// Card-shaped skeletons in real grid positions, error -> the ErrorState
// re-house + Try again re-firing the query, empty -> the verbatim copy +
// "Browse listings" CTA, populated -> payload order with pre-checked hearts
// and D-06 stamps for every carried status (UI-09 — stampAllStatuses; the
// :185 'Available' flip re-pinned same-commit as the opt-in), unsave removing
// the card optimistically, and a failed unsave rolling it back into place
// (E14). Transport: apiFetch rides the stubbed global fetch (Phase 2 test
// idiom).

function jsonRes(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const ERROR_BODY = {
  error: { code: "INTERNAL", message: "Something broke." },
};

const SAVED_AVAILABLE = {
  slug: "hero-sprint-pro-ab12cd34",
  title: "Hero Sprint pro cycle",
  price: 150000,
  condition: "GOOD",
  negotiable: true,
  hostel: "BH1",
  coverPublicId: null,
  createdAt: "2026-10-30T10:00:00.000Z",
  status: "AVAILABLE",
  savedAt: "2026-10-31T09:00:00.000Z",
};

const SAVED_SOLD = {
  ...SAVED_AVAILABLE,
  slug: "cuddle-mattress-ef56ab78",
  title: "Cuddle mattress 6x3",
  price: 0,
  condition: "FAIR",
  negotiable: false,
  hostel: "GH",
  status: "SOLD",
  savedAt: "2026-10-31T10:00:00.000Z",
};

/** Mount the page at its real route. `current.items` backs the mutable
 * /api/favorites payload; the GET answers `getStatus` (500 renders ERROR_BODY)
 * and DELETE /api/favorites/:slug mutates it on success and answers
 * `deleteStatus` verbatim on failure. */
function mountFavorites(
  items: Array<Record<string, unknown>>,
  deleteStatus = 200,
  getStatus = 200,
) {
  const current = { items: [...items] };
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === "/api/favorites" && init?.method !== "DELETE") {
        if (getStatus !== 200) return jsonRes(ERROR_BODY, getStatus);
        return jsonRes({ items: current.items });
      }
      if (init?.method === "DELETE" && path.startsWith("/api/favorites/")) {
        if (deleteStatus === 200) {
          const slug = path.replace("/api/favorites/", "");
          current.items = current.items.filter((item) => item.slug !== slug);
          return jsonRes({ ok: true });
        }
        return jsonRes(ERROR_BODY, deleteStatus);
      }
      return jsonRes({}, 404);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  const render = renderListings(
    <Routes>
      <Route path="/favorites" element={<FavoritesPage />} />
      {/* 21-01 LAND-07 re-pin: the probe follows the CTA's /browse target. */}
      <Route path="/browse" element={<p data-testid="feed-probe">feed</p>} />
    </Routes>,
    { route: "/favorites", session: "authenticated" },
  );
  return { fetchMock, current, ...render };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("FavoritesPage — pending state (S6.6/E8)", () => {
  it("renders 8 Card-shaped skeletons in real grid positions — never the empty state", async () => {
    let resolveFavorites!: (res: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolveFavorites = resolve;
          }),
      ),
    );
    const { container } = renderListings(
      <Routes>
        <Route path="/favorites" element={<FavoritesPage />} />
      </Routes>,
      { route: "/favorites", session: "authenticated" },
    );
    const cards = container.querySelectorAll('main [data-slot="card"]');
    expect(cards).toHaveLength(8);
    expect(
      container.querySelector('main .grid [data-slot="card"]'),
    ).not.toBeNull();
    expect(screen.queryByText("No favorites yet")).toBeNull();
    resolveFavorites(jsonRes({ items: [] }));
    expect(await screen.findByText("No favorites yet")).toBeTruthy();
  });
});

describe("FavoritesPage — error state (S6.6/E8)", () => {
  it("re-houses the query failure into ErrorState with the server message as the heading and Try again re-firing the query (18-03)", async () => {
    const { fetchMock } = mountFavorites([], 200, 500);
    expect(await screen.findByText("Something broke.")).toBeTruthy();
    // Re-pinned onto the ErrorState seam (18-03 re-house) — the parsed server
    // message rides the heading slot verbatim (WR-03), not the fixed cause.
    const errorState = document.querySelector('[data-slot="error-state"]');
    expect(errorState).not.toBeNull();
    expect(errorState!.querySelector("h2")?.textContent).toBe(
      "Something broke.",
    );
    expect(screen.queryByText("Can't reach the marketplace")).toBeNull();
    const callsBefore = fetchMock.mock.calls.filter(
      ([input, init]) =>
        String(input) === "/api/favorites" && init?.method !== "DELETE",
    ).length;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(
          ([input, init]) =>
            String(input) === "/api/favorites" && init?.method !== "DELETE",
        ).length,
      ).toBeGreaterThan(callsBefore),
    );
  });
});

describe("FavoritesPage — empty state (S6.6/E8)", () => {
  // 21-01 LAND-07 re-pin: the CTA's destination is the member feed at /browse.
  it("renders 'No favorites yet' with the verbatim body and the 'Browse listings' CTA navigating to /browse", async () => {
    mountFavorites([]);
    expect(await screen.findByText("No favorites yet")).toBeTruthy();
    // Re-pinned onto the EmptyState seam (18-03 re-house) — copy byte-identical.
    expect(document.querySelector('[data-slot="empty-state"]')).not.toBeNull();
    expect(
      screen.getByText(
        "Tap the heart on any listing to keep track of it here.",
      ),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Browse listings" }),
    );
    // 21-01 evidence-parseability restructure (the 17-02 lesson): the probe
    // mount waits via act flushes and asserts as a bare expectation OUTSIDE
    // waitFor — the findBy* path routes timeout errors through getElementError,
    // whose prettyDOM dump breaks strict TAP evidence parsing. The probe
    // mounts synchronously with the click's router update; the flushes cover
    // the lazy-chunk case.
    let probeMounted = false;
    for (let i = 0; i < 20 && !probeMounted; i += 1) {
      probeMounted = screen.queryByTestId("feed-probe") !== null;
      if (!probeMounted) await act(async () => {});
    }
    expect(probeMounted).toBe(true);
  });
});

describe("FavoritesPage — populated grid (S6.2-6.5/E8)", () => {
  it("renders cards in payload order (most-recently-saved first) with pre-checked hearts and a stamp for the SOLD favorite", async () => {
    const { container } = mountFavorites([SAVED_SOLD, SAVED_AVAILABLE]);
    const sold = await screen.findByText("Cuddle mattress 6x3");
    const available = screen.getByText("Hero Sprint pro cycle");
    // Payload order renders verbatim — the server join already orders
    // most-recently-saved first (04-02); the page adds no reordering.
    expect(
      sold.compareDocumentPosition(available) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // Hearts pre-checked: every row is saved (aria-pressed + remove label).
    for (const title of ["Cuddle mattress 6x3", "Hero Sprint pro cycle"]) {
      const heart = screen.getByRole("button", {
        name: `Remove ${title} from saved`,
      });
      expect(heart.getAttribute("aria-pressed")).toBe("true");
    }
    expect(
      screen.queryByRole("button", { name: "Save Cuddle mattress 6x3" }),
    ).toBeNull();
    // FAV-02 literal: the SOLD favorite stays listed, stamped (D-06); the
    // AVAILABLE one stamps too (UI-09 — the stampAllStatuses opt-in). The
    // phase's one legitimately-moved assertion re-pins HERE, same commit as
    // the opt-in: 'Available' now renders beside the pre-checked heart on
    // the D-05 success ink (the feed-side no-AVAILABLE-stamp pins in
    // ListingCard.test.tsx stay green via the default-false opt-in).
    expect(screen.getByText("Sold")).toBeTruthy();
    const availableStamp = screen.getByText("Available");
    for (const cls of ["text-success", "bg-background", "rounded-xs"]) {
      expect(availableStamp.className).toContain(cls);
    }
    // Heading is number-neutral; no count line exists.
    expect(screen.getByText("Saved items")).toBeTruthy();
    expect(container.textContent).not.toContain("2 items");
  });
});

describe("FavoritesPage — optimistic unsave (S6.4/E14)", () => {
  it("removes the card optimistically while the DELETE is in flight and keeps it gone after the refetch", async () => {
    let resolveDelete!: (res: Response) => void;
    const deferredDelete = new Promise<Response>((resolve) => {
      resolveDelete = resolve;
    });
    const current = { items: [SAVED_SOLD, SAVED_AVAILABLE] };
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path === "/api/favorites" && init?.method !== "DELETE") {
          return jsonRes({ items: current.items });
        }
        if (
          init?.method === "DELETE" &&
          path === `/api/favorites/${SAVED_SOLD.slug}`
        ) {
          return deferredDelete.then(() => {
            current.items = current.items.filter(
              (item) => item.slug !== SAVED_SOLD.slug,
            );
            return jsonRes({ ok: true });
          });
        }
        return jsonRes({}, 404);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    renderListings(
      <Routes>
        <Route path="/favorites" element={<FavoritesPage />} />
      </Routes>,
      { route: "/favorites", session: "authenticated" },
    );
    await screen.findByText("Cuddle mattress 6x3");
    await userEvent.click(
      screen.getByRole("button", {
        name: "Remove Cuddle mattress 6x3 from saved",
      }),
    );
    // Optimistic: the card leaves the grid while the DELETE is still pending.
    await waitFor(() =>
      expect(screen.queryByText("Cuddle mattress 6x3")).toBeNull(),
    );
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
    resolveDelete(jsonRes({ ok: true }));
    // The settle invalidation refetches server truth — still gone.
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([input]) =>
          String(input).startsWith("/api/favorites"),
        ).length,
      ).toBeGreaterThanOrEqual(3),
    );
    expect(screen.queryByText("Cuddle mattress 6x3")).toBeNull();
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
  });

  it("rolls the card back into place when the unsave fails (E14 — the snap-back is the feedback)", async () => {
    // Deferred failing DELETE: the optimistic window must be observable before
    // the 500 lands, or removal + rollback collapse into one flush.
    let resolveDelete!: (res: Response) => void;
    const deferredDelete = new Promise<Response>((resolve) => {
      resolveDelete = resolve;
    });
    const current = { items: [SAVED_SOLD, SAVED_AVAILABLE] };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path === "/api/favorites" && init?.method !== "DELETE") {
          return jsonRes({ items: current.items });
        }
        if (
          init?.method === "DELETE" &&
          path === `/api/favorites/${SAVED_SOLD.slug}`
        ) {
          return deferredDelete;
        }
        return jsonRes({}, 404);
      }),
    );
    renderListings(
      <Routes>
        <Route path="/favorites" element={<FavoritesPage />} />
      </Routes>,
      { route: "/favorites", session: "authenticated" },
    );
    await screen.findByText("Cuddle mattress 6x3");
    await userEvent.click(
      screen.getByRole("button", {
        name: "Remove Cuddle mattress 6x3 from saved",
      }),
    );
    // Optimistic removal happens first...
    await waitFor(() =>
      expect(screen.queryByText("Cuddle mattress 6x3")).toBeNull(),
    );
    // ...then the failure rolls the card back into place, still saved and
    // stamped (no per-card toast — the snap-back IS the feedback).
    resolveDelete(jsonRes(ERROR_BODY, 500));
    expect(await screen.findByText("Cuddle mattress 6x3")).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: "Remove Cuddle mattress 6x3 from saved",
      }),
    ).toBeTruthy();
    expect(screen.getByText("Sold")).toBeTruthy();
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
  });
});

// MOTION-03 keepPreviousData (19-01): this surface's identity-scoped key
// changes only on session transitions this phase does not choreograph, so the
// honest pins are remount/refetch silence: pre-seeded data renders with no
// skeleton, and a held background refetch never unmounts the rendered data to
// a skeleton. Assertions key on skeleton DOM presence (isPending semantics),
// never isLoading.
describe("FavoritesPage — keepPreviousData remount/refetch silence (MOTION-03)", () => {
  it("renders pre-seeded data immediately with no skeleton and never unmounts it mid-refetch", async () => {
    // The wire is HELD: nothing but the pre-seed can put data on the page, and
    // the background refetch it triggers stays observable.
    let resolveRefetch!: (res: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolveRefetch = resolve;
          }),
      ),
    );
    const { queryClient, container } = renderListings(
      <Routes>
        <Route path="/seed" element={<Link to="/favorites">enter</Link>} />
        <Route path="/favorites" element={<FavoritesPage />} />
        <Route path="/" element={<p data-testid="feed-probe">feed</p>} />
      </Routes>,
      { route: "/seed", session: "authenticated" },
    );
    // (a) PRE-seed the identity-scoped key (the harness fixture user "u1")
    // before the page ever mounts.
    queryClient.setQueryData(["favorites", "items", "u1"], {
      items: [SAVED_AVAILABLE, SAVED_SOLD],
    });
    await userEvent.click(screen.getByRole("link", { name: "enter" }));
    // The cached payload renders IMMEDIATELY — no skeleton phase, no
    // empty-state flash.
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(screen.getByText("Cuddle mattress 6x3")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(0);
    expect(container.querySelector('[data-slot="empty-state"]')).toBeNull();
    // (b) Held background refetch: the rendered data NEVER unmounts to a
    // skeleton mid-refetch — the swap-silence contract at the surface level.
    act(() => {
      void queryClient.invalidateQueries({
        queryKey: ["favorites", "items", "u1"],
      });
    });
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(screen.getByText("Cuddle mattress 6x3")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(0);
    // The refetch lands server truth; the data swaps in place.
    resolveRefetch(jsonRes({ items: [SAVED_AVAILABLE] }));
    await waitFor(() =>
      expect(screen.queryByText("Cuddle mattress 6x3")).toBeNull(),
    );
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(0);
  });
});

// STATES-03 stale-data label (19-03): the byte-locked muted "Offline — showing
// saved data" row at the data-region top while offline AND the favorites query
// holds rendered data (isSuccess), never over skeletons/errors, clearing the
// moment connectivity returns. The offline seam is onlineManager.setOnline —
// the ONE source (19-02's useIsOffline); hygiene resets with setOnline(true)
// in both hooks so offline state never leaks across tests, and every presence
// pin renders data online FIRST, then flips the manager (a query mounted
// already-offline with no cache pauses and holds skeletons).
describe("FavoritesPage — offline stale-data label (19-03, STATES-03)", () => {
  const OFFLINE_LABEL = "Offline — showing saved data";

  beforeEach(() => {
    onlineManager.setOnline(true);
  });

  afterEach(() => {
    cleanup();
    onlineManager.setOnline(true);
  });

  it("shows the byte-locked label above the grid while offline with rendered data, absent while online", async () => {
    mountFavorites([SAVED_AVAILABLE]);
    expect(await screen.findByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(screen.queryByText(OFFLINE_LABEL)).toBeNull();
    act(() => {
      onlineManager.setOnline(false);
    });
    const label = screen.getByText(OFFLINE_LABEL);
    expect(label.getAttribute("role")).toBe("status");
    expect(label.className).toContain("text-sm");
    expect(label.className).toContain("text-muted-foreground");
    // The 14px label rung — never text-xs.
    expect(label.className).not.toContain("text-xs");
    // ONE mount ABOVE the success content — the label precedes the grid.
    expect(
      label.compareDocumentPosition(screen.getByText("Hero Sprint pro cycle")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("never renders over skeletons — absent while the first load is held offline (isPending)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    const { container } = renderListings(
      <Routes>
        <Route path="/favorites" element={<FavoritesPage />} />
      </Routes>,
      { route: "/favorites", session: "authenticated" },
    );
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

  it("never renders over the error branch — absent while offline after a failed fetch", async () => {
    const { container } = mountFavorites([], 200, 500);
    expect(await screen.findByText("Something broke.")).toBeTruthy();
    expect(container.querySelector('[data-slot="error-state"]')).toBeTruthy();
    act(() => {
      onlineManager.setOnline(false);
    });
    expect(screen.queryByText(OFFLINE_LABEL)).toBeNull();
    expect(container.querySelector('[data-slot="error-state"]')).toBeTruthy();
  });

  it("clears the moment connectivity returns — setOnline(true) drops the label while the grid stays", async () => {
    mountFavorites([SAVED_AVAILABLE]);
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

// CR-01 identity-flip pin (19 fix leg): the identity-scoped key's ONLY variable
// part is the session identity, so a keepPreviousData placeholder would serve
// the PREVIOUS account's query data to the new identity as "success" —
// query-core retains the observer's last-query reference across the key change
// and the identity purge (removeQueries) cannot reach it — rendering account
// A's saved rows into account B's first render and defeating the 04-review
// M-02 invariant the key scoping exists for. The flag carries zero swap value
// on this key (it never changes from user input); the pin proves an in-place
// u1 → u2 flip (the FeedPage M-02 idiom) renders the pending skeleton state —
// never u1's rows — while u2's fetch is held on the wire.
describe("FavoritesPage — identity-flip placeholder guard (CR-01)", () => {
  it("renders no u1 rows after an in-place identity flip to u2 — the pending skeleton state, never the placeholder", async () => {
    // The wire is HELD: u2's post-flip fetch can never resolve, so whatever
    // renders after the flip is cache/placeholder truth, observable forever.
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) =>
        String(input) === "/api/favorites"
          ? new Promise<Response>(() => {})
          : Promise.resolve(jsonRes({}, 404)),
      ),
    );
    const { queryClient, container } = renderListings(
      <Routes>
        <Route path="/seed" element={<Link to="/favorites">enter</Link>} />
        <Route path="/favorites" element={<FavoritesPage />} />
      </Routes>,
      { route: "/seed", session: "authenticated" },
    );
    // (a) PRE-seed account A's identity-scoped key (the harness fixture user
    // "u1") before the page mounts — the 19-01 pin idiom; A's rows render
    // from the cache.
    queryClient.setQueryData(["favorites", "items", "u1"], {
      items: [SAVED_AVAILABLE, SAVED_SOLD],
    });
    await userEvent.click(screen.getByRole("link", { name: "enter" }));
    // Setup proof: the pin is not vacuous — u1 sees u1's own rows.
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
    // (b) The in-place identity flip (the M-02 idiom, FeedPage.test.tsx):
    // u2 signs in on the SAME mounted surface. B's first render must be the
    // pending skeleton state — NEVER u1's rows as placeholder "success".
    act(() => {
      useSession.setState({
        status: "authenticated",
        user: { ...SESSION_USER, id: "u2" },
      });
    });
    // Scalar-first RED (the 19-05 TAP discipline: the failure diagnostic stays
    // a single line — a toBeNull failure pretty-prints the whole element into
    // the YAML block and breaks the strict RED evidence parser).
    expect(
      container.querySelectorAll('[data-slot="skeleton"]').length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText("Hero Sprint pro cycle")).toBeNull();
    expect(screen.queryByText("Cuddle mattress 6x3")).toBeNull();
  });
});
