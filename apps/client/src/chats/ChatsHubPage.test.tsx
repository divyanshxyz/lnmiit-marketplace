import { onlineManager } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../stores/session";
import { renderListings, SESSION_USER } from "../test/listings-ui";
import { ChatsHubPage } from "./ChatsHubPage";

// S7/D-10 hub contract, checkable (05-04 Task 3): the D-10 row anatomy from a
// chatRoomsResponseSchema fixture (thumbnail via the card delivery preset,
// counterpart name + right-aligned timeAgo, the one-line last-event preview
// across all four kinds, the listing status stamp — the 18-04 re-voice to the
// ONE stamp ink set, paper-ground), the E3 state matrix (skeleton-then-rows,
// the ErrorState re-house with Try again re-fire, the EmptyState re-house with
// the documented copy), the "Student" fallback, and one Link per room into
// /chats/:roomId. Transport: apiFetch rides the stubbed global fetch.

function jsonRes(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const ROOM_BASE = {
  id: "room-1",
  listing: {
    slug: "hero-sprint-pro-ab12cd34",
    title: "Hero Sprint pro cycle",
    price: 150000,
    status: "AVAILABLE",
    coverPublicId: "listings/cover01",
  },
  counterpart: { id: "user-2", displayName: "Riya Seller" },
  lastActivityAt: new Date(Date.now() - 3_600_000).toISOString(), // "1h ago"
  lastEvent: {
    kind: "TEXT",
    body: "Is this still available?",
    offer: null,
    createdAt: new Date(Date.now() - 3_600_000).toISOString(),
  },
};

function hubRoom(overrides: Record<string, unknown> = {}) {
  return {
    ...ROOM_BASE,
    ...overrides,
    listing: { ...ROOM_BASE.listing, ...(overrides.listing as object) },
    counterpart: {
      ...ROOM_BASE.counterpart,
      ...(overrides.counterpart as object),
    },
    lastEvent: { ...ROOM_BASE.lastEvent, ...(overrides.lastEvent as object) },
  };
}

/** Mount the hub at its real route with a /api/chats responder. */
function mountHub(chats: unknown, status = 200) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input) === "/api/chats") return jsonRes(chats, status);
    return jsonRes({ error: { code: "NOT_FOUND", message: "nope" } }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  const render = renderListings(
    <Routes>
      <Route path="/chats" element={<ChatsHubPage />} />
      {/* 21-01 LAND-07 re-pin: the probe follows the CTA's /browse target. */}
      <Route path="/browse" element={<div>home-probe</div>} />
    </Routes>,
    { route: "/chats", session: "authenticated" },
  );
  return { fetchMock, ...render };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.setState({ status: "loading", user: null });
});

describe("ChatsHubPage — D-10 row anatomy", () => {
  it("renders one Link per room with thumbnail, name, timeAgo, preview, and status badge", async () => {
    const { container } = mountHub({ rooms: [hubRoom()] });
    const row = await screen.findByText("Riya Seller");
    expect(row).toBeTruthy();
    // 48x48 thumbnail through the ListingCard cover delivery preset.
    const thumb = container.querySelector('main img[src*="listings/cover01"]');
    expect(thumb?.getAttribute("src")).toContain(
      "f_auto,q_auto,w_400,h_400,c_fill",
    );
    expect(thumb?.className).toContain("rounded-md");
    expect(thumb?.className).toContain("object-cover");
    // Line 1: name + right-aligned timeAgo of last activity.
    expect(screen.getByText("Riya Seller")).toBeTruthy();
    expect(screen.getByText("1h ago")).toBeTruthy();
    // Line 2: the last TEXT event body.
    expect(screen.getByText("Is this still available?")).toBeTruthy();
    // Right: the listing status stamp (the 18-04 re-voice).
    expect(screen.getByText("Available")).toBeTruthy();
    // The row is ONE link into the room.
    const link = container.querySelector('a[href="/chats/room-1"]');
    expect(link).not.toBeNull();
  });

  it.each([
    [
      "TEXT",
      { kind: "TEXT", body: "Can you do 1100?", offer: null, createdAt: "x" },
      "Can you do 1100?",
    ],
    [
      "OFFER pending",
      {
        kind: "OFFER",
        body: null,
        offer: { amount: 120000, status: "PENDING" },
        createdAt: "x",
      },
      "₹1,200 offer · Pending",
    ],
    [
      "OFFER accepted",
      {
        kind: "OFFER",
        body: null,
        offer: { amount: 120000, status: "ACCEPTED" },
        createdAt: "x",
      },
      "₹1,200 offer · Accepted",
    ],
    [
      "SYSTEM",
      {
        kind: "SYSTEM",
        body: "This item is now reserved",
        offer: null,
        createdAt: "x",
      },
      "This item is now reserved",
    ],
    [
      "NONE",
      { kind: "NONE", body: null, offer: null, createdAt: null },
      "No messages yet",
    ],
  ])(
    "renders the %s last-event preview per the D-10 contract",
    async (_kind, lastEvent, expected) => {
      mountHub({ rooms: [hubRoom({ lastEvent })] });
      expect(await screen.findByText(expected)).toBeTruthy();
    },
  );

  it("falls back to the generic campus identity 'Student' for a null display name (03-06 precedent)", async () => {
    mountHub({
      rooms: [hubRoom({ counterpart: { id: "user-2", displayName: null } })],
    });
    expect(await screen.findByText("Student")).toBeTruthy();
    expect(screen.queryByText("Riya Seller")).toBeNull();
  });

  it("renders the bg-muted square with a muted ImagePlus when the cover is missing (the row degrades, never breaks)", async () => {
    const { container } = mountHub({
      rooms: [hubRoom({ listing: { coverPublicId: null } })],
    });
    await screen.findByText("Riya Seller");
    expect(container.querySelector("main img")).toBeNull();
    expect(
      container.querySelector("main svg.lucide-image-plus"),
    ).not.toBeNull();
  });

  it("renders all rooms in server order (no load-more), each linking into its room", async () => {
    const { container } = mountHub({
      rooms: [
        hubRoom({ id: "room-a" }),
        hubRoom({
          id: "room-b",
          listing: {
            slug: "study-desk-bc23de45",
            title: "Study desk",
            coverPublicId: null,
          },
        }),
      ],
    });
    await screen.findAllByText("Riya Seller");
    const hrefs = Array.from(
      container.querySelectorAll('main a[href^="/chats/"]'),
    ).map((link) => link.getAttribute("href"));
    expect(hrefs).toEqual(["/chats/room-a", "/chats/room-b"]);
  });
});

describe("ChatsHubPage — the status stamp ink set (18-04 re-voice)", () => {
  it.each([
    [
      "AVAILABLE",
      "Available",
      ["rounded-xs", "border-current", "text-success"],
    ],
    ["RESERVED", "Reserved", ["rounded-xs", "border-current", "text-warning"]],
    [
      "SOLD",
      "Sold",
      ["rounded-xs", "bg-foreground", "text-background", "border-transparent"],
    ],
    [
      "ARCHIVED",
      "Archived",
      ["rounded-xs", "border-current", "text-muted-foreground"],
    ],
  ])(
    "renders the %s stamp from the shared label map (paper-ground — no bg-background on the page)",
    async (status, label, styleClasses) => {
      mountHub({
        rooms: [hubRoom({ listing: { status } })],
      });
      await screen.findByText("Riya Seller");
      const badge = screen.getByText(label);
      for (const styleClass of styleClasses) {
        expect(badge.className).toContain(styleClass);
      }
      // The retired S3.1 mappings never return (no secondary/outline badge).
      expect(badge.className).not.toContain("bg-secondary");
      expect(badge.className).not.toContain("border-border");
      expect(badge.className).not.toContain("bg-background");
    },
  );
});

describe("ChatsHubPage — the unread chip (18-01 wire consumption)", () => {
  it("renders the accent chip with the mono numeral and the sr-only ' unread' suffix when unreadCount > 0", async () => {
    mountHub({ rooms: [hubRoom({ unreadCount: 3 })] });
    // The numeral is the chip's direct text child (the sr-only suffix is a
    // nested span, invisible to getByText's direct-text matching).
    const chip = await screen.findByText("3");
    expect(chip.className).toContain("bg-primary");
    expect(chip.className).toContain("font-mono");
    expect(chip.className).toContain("min-w-5");
    expect(chip.className).toContain("rounded-full");
    // The committed sr-only text carries a leading space (" unread" — the
    // screen-reader concatenation "3 unread"); RTL normalizes the ELEMENT text
    // but not the MATCHER string, so the query matches on the trimmed form.
    const srOnly = screen.getByText("unread");
    expect(srOnly.className).toContain("sr-only");
  });

  it("renders no chip when unreadCount is 0", async () => {
    const { container } = mountHub({ rooms: [hubRoom({ unreadCount: 0 })] });
    await screen.findByText("Riya Seller");
    expect(screen.queryByText("0")).toBeNull();
    // The accent fill appears nowhere in a zero-unread row (the chip is the
    // row's only bg-primary consumer).
    expect(container.querySelector("main .bg-primary")).toBeNull();
    expect(container.querySelector("main .sr-only")).toBeNull();
  });

  it("renders no chip when the field is absent (stale payload shape — zero churn)", async () => {
    const { container } = mountHub({ rooms: [hubRoom()] });
    await screen.findByText("Riya Seller");
    expect(container.querySelector("main .bg-primary")).toBeNull();
    expect(container.querySelector("main .sr-only")).toBeNull();
    expect(container.querySelector("main .font-mono")).toBeNull();
  });
});

describe("ChatsHubPage — E3 state matrix", () => {
  it("renders row-shaped skeletons on first load, then the rows (never a spinner-only page, never a flash of empty)", async () => {
    let release!: (res: Response) => void;
    const deferred = new Promise<Response>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => deferred),
    );
    const { container } = renderListings(
      <Routes>
        <Route path="/chats" element={<ChatsHubPage />} />
      </Routes>,
      { route: "/chats", session: "authenticated" },
    );
    // Skeletons in real list positions (thumb square + two text bars x 5).
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-slot="skeleton"]').length,
      ).toBeGreaterThan(0);
    });
    expect(screen.queryByText("No chats yet")).toBeNull();
    release(jsonRes({ rooms: [hubRoom()] }));
    expect(await screen.findByText("Riya Seller")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(0);
  });

  it("re-houses the query failure into ErrorState with the server message as the heading and Try again re-firing the query (18-04)", async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/chats") {
        calls += 1;
        return calls === 1
          ? jsonRes({ error: { code: "INTERNAL", message: "boom" } }, 500)
          : jsonRes({ rooms: [hubRoom()] });
      }
      return jsonRes({ error: { code: "NOT_FOUND", message: "nope" } }, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderListings(
      <Routes>
        <Route path="/chats" element={<ChatsHubPage />} />
      </Routes>,
      { route: "/chats", session: "authenticated" },
    );
    expect(await screen.findByText("boom")).toBeTruthy();
    // Re-pinned onto the ErrorState seam (18-04 re-house) with the WR-03
    // server-message convention: the parsed server message rides the heading
    // slot verbatim, not the fixed cause; the body is the next-step sentence.
    const errorState = document.querySelector('[data-slot="error-state"]');
    expect(errorState).not.toBeNull();
    expect(errorState!.querySelector("h2")?.textContent).toBe("boom");
    expect(
      screen.getByText("Check your connection and try again."),
    ).toBeTruthy();
    expect(screen.queryByText("Can't reach the marketplace")).toBeNull();
    expect(screen.queryByText("Riya Seller")).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Riya Seller")).toBeTruthy();
    expect(
      fetchMock.mock.calls.filter(([input]) => String(input) === "/api/chats")
        .length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("renders the documented empty state in the EmptyState geometry and its Browse listings path into the feed (18-04 re-house)", async () => {
    const user = userEvent.setup();
    mountHub({ rooms: [] });
    expect(await screen.findByText("No chats yet")).toBeTruthy();
    // Re-pinned onto the EmptyState seam (18-04 re-house) — copy byte-identical.
    expect(document.querySelector('[data-slot="empty-state"]')).not.toBeNull();
    expect(
      screen.getByText(
        "Start a chat from any listing to negotiate with the seller.",
      ),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Browse listings" }));
    // 21-01 evidence-parseability restructure (the 17-02 lesson): the probe
    // mount waits via act flushes and asserts as a bare expectation OUTSIDE
    // waitFor — the findBy* path routes timeout errors through getElementError,
    // whose prettyDOM dump breaks strict TAP evidence parsing. The probe
    // mounts synchronously with the click's router update; the flushes cover
    // the lazy-chunk case.
    let probeMounted = false;
    for (let i = 0; i < 20 && !probeMounted; i += 1) {
      probeMounted = screen.queryByText("home-probe") !== null;
      if (!probeMounted) await act(async () => {});
    }
    expect(probeMounted).toBe(true);
  });
});

// MOTION-03 keepPreviousData (19-01): the identity-scoped rooms key changes
// only on session transitions this phase does not choreograph, so the honest
// pins are remount/refetch silence: pre-seeded rooms render with no skeleton,
// and a held background refetch never unmounts them to a skeleton.
// Assertions key on skeleton DOM presence (isPending semantics), never
// isLoading.
describe("ChatsHubPage — keepPreviousData remount/refetch silence (MOTION-03)", () => {
  it("renders pre-seeded rooms immediately with no skeleton and never unmounts them mid-refetch", async () => {
    // The wire is HELD: nothing but the pre-seed can put rows on the page, and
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
        <Route path="/seed" element={<Link to="/chats">enter</Link>} />
        <Route path="/chats" element={<ChatsHubPage />} />
        <Route path="/" element={<div>home-probe</div>} />
      </Routes>,
      { route: "/seed", session: "authenticated" },
    );
    // (a) PRE-seed the identity-scoped key (the harness fixture user "u1")
    // before the page ever mounts — the cached shape IS the rooms array (the
    // queryFn returns the parsed response's rooms).
    queryClient.setQueryData(["chats", "rooms", "u1"], [hubRoom()]);
    await userEvent.click(screen.getByRole("link", { name: "enter" }));
    // The cached rows render IMMEDIATELY — no skeleton phase, no empty-state
    // flash.
    expect(screen.getByText("Riya Seller")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(0);
    expect(container.querySelector('[data-slot="empty-state"]')).toBeNull();
    // (b) Held background refetch: the rendered rows NEVER unmount to a
    // skeleton mid-refetch — the swap-silence contract at the surface level.
    act(() => {
      void queryClient.invalidateQueries({
        queryKey: ["chats", "rooms", "u1"],
      });
    });
    expect(screen.getByText("Riya Seller")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(0);
    // The refetch lands server truth; the rows swap in place.
    resolveRefetch(
      jsonRes({
        rooms: [
          hubRoom({
            id: "room-2",
            counterpart: { id: "user-3", displayName: "Arjun Buyer" },
          }),
        ],
      }),
    );
    await waitFor(() => expect(screen.queryByText("Riya Seller")).toBeNull());
    expect(screen.getByText("Arjun Buyer")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(0);
  });
});

// STATES-03 stale-data label (19-03): the byte-locked muted "Offline — showing
// saved data" row at the data-region top (above the room-row list) while
// offline AND the rooms query holds rendered data (isSuccess), never over
// skeletons/errors, clearing the moment connectivity returns. The offline seam
// is onlineManager.setOnline — the ONE source (19-02's useIsOffline); hygiene
// resets with setOnline(true) in both hooks so offline state never leaks
// across tests, and every presence pin renders data online FIRST, then flips
// the manager (a query mounted already-offline with no cache pauses and holds
// skeletons). The chat room's own ConnectionBanner is a different surface and
// untouched here.
describe("ChatsHubPage — offline stale-data label (19-03, STATES-03)", () => {
  const OFFLINE_LABEL = "Offline — showing saved data";

  beforeEach(() => {
    onlineManager.setOnline(true);
  });

  afterEach(() => {
    cleanup();
    onlineManager.setOnline(true);
  });

  it("shows the byte-locked label above the room rows while offline with rendered data, absent while online", async () => {
    mountHub({ rooms: [hubRoom()] });
    expect(await screen.findByText("Riya Seller")).toBeTruthy();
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
    // ONE mount ABOVE the success content — the label precedes the rows.
    expect(
      label.compareDocumentPosition(screen.getByText("Riya Seller")) &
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
        <Route path="/chats" element={<ChatsHubPage />} />
      </Routes>,
      { route: "/chats", session: "authenticated" },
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
    const { container } = mountHub(
      { error: { code: "INTERNAL", message: "boom" } },
      500,
    );
    expect(await screen.findByText("boom")).toBeTruthy();
    expect(container.querySelector('[data-slot="error-state"]')).toBeTruthy();
    act(() => {
      onlineManager.setOnline(false);
    });
    expect(screen.queryByText(OFFLINE_LABEL)).toBeNull();
    expect(container.querySelector('[data-slot="error-state"]')).toBeTruthy();
  });

  it("clears the moment connectivity returns — setOnline(true) drops the label while the rows stay", async () => {
    mountHub({ rooms: [hubRoom()] });
    expect(await screen.findByText("Riya Seller")).toBeTruthy();
    act(() => {
      onlineManager.setOnline(false);
    });
    expect(screen.getByText(OFFLINE_LABEL)).toBeTruthy();
    act(() => {
      onlineManager.setOnline(true);
    });
    expect(screen.queryByText(OFFLINE_LABEL)).toBeNull();
    expect(screen.getByText("Riya Seller")).toBeTruthy();
  });
});

// CR-01 identity-flip pin (19 fix leg) — the FavoritesPage mirror for the
// rooms query: the identity-scoped ["chats","rooms",userId] key's ONLY
// variable part is the session identity, so a keepPreviousData placeholder
// would serve the previous account's rooms (counterpart names + last-message
// previews) to the new identity as "success" — query-core retains the
// observer's last-query reference across the key change and no cache purge
// can reach it. The flag carries zero swap value on this key; the pin proves
// an in-place u1 → u2 flip (the FeedPage M-02 idiom) renders the pending
// skeleton state — never u1's room rows — while u2's fetch is held.
describe("ChatsHubPage — identity-flip placeholder guard (CR-01)", () => {
  it("renders no u1 room rows after an in-place identity flip to u2 — the pending skeleton state, never the placeholder", async () => {
    // The wire is HELD: u2's post-flip fetch can never resolve, so whatever
    // renders after the flip is cache/placeholder truth, observable forever.
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    const { queryClient, container } = renderListings(
      <Routes>
        <Route path="/seed" element={<Link to="/chats">enter</Link>} />
        <Route path="/chats" element={<ChatsHubPage />} />
      </Routes>,
      { route: "/seed", session: "authenticated" },
    );
    // (a) PRE-seed account A's rooms (the harness fixture user "u1"; the
    // cached shape IS the rooms array — the queryFn returns the parsed
    // response's rooms) before the page mounts — the 19-01 pin idiom.
    queryClient.setQueryData(["chats", "rooms", "u1"], [hubRoom()]);
    await userEvent.click(screen.getByRole("link", { name: "enter" }));
    // Setup proof: the pin is not vacuous — u1 sees u1's own room row.
    expect(screen.getByText("Riya Seller")).toBeTruthy();
    // (b) The in-place identity flip (the M-02 idiom, FeedPage.test.tsx):
    // u2 signs in on the SAME mounted surface. B's first render must be the
    // pending skeleton state — NEVER u1's rooms as placeholder "success".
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
    expect(screen.queryByText("Riya Seller")).toBeNull();
  });
});

// 20-01 Task 2 (MOTION-01): the hub-row Link gives the locked hover recipe —
// background steps to --accent (the hover-surface token, NOT the brand accent)
// at the token duration/ease. jsdom performs no layout — the class list IS the
// contract. Additive pin; zero existing assertions touched.
describe("ChatsHubPage — MOTION-01 hub-row hover recipe (20-01)", () => {
  it("the hub-row Link carries the accent hover step at the token duration", async () => {
    const { container } = mountHub({ rooms: [hubRoom()] });
    await screen.findByText("Riya Seller");
    const link = container.querySelector('a[href="/chats/room-1"]');
    expect(link).not.toBeNull();
    expect(link?.className).toContain("transition-colors");
    expect(link?.className).toContain("duration-(--motion-fast)");
    expect(link?.className).toContain("ease-(--ease-standard)");
    expect(link?.className).toContain("hover:bg-accent");
  });
});
