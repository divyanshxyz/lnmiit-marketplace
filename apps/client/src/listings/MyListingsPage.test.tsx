import { onlineManager } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderListings } from "../test/listings-ui";
import { MyListingsPage } from "./MyListingsPage";

// UI-SPEC S5 contract, checkable: the owner grid (Edit/Delete rows OUTSIDE the
// whole-card link), Edit -> /listings/:slug/edit, delete sharing the S3 dialog
// with the verbatim copy and removing the card only after a successful DELETE,
// failure keeping the card, and the empty state with the exact copy + CTA.
// Transport: apiFetch rides the stubbed global fetch (Phase 2 test idiom).

const SLUG_A = "hero-sprint-pro-ab12cd34";
const SLUG_B = "cuddle-mattress-ef56ab78";

function jsonRes(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const ERROR_BODY = {
  error: { code: "NOT_FOUND", message: "Listing not found." },
};

const CONFLICT_BODY = {
  error: { code: "CONFLICT", message: "Someone just changed this listing." },
};

// The server's RELIST_CAP_MESSAGE verbatim (rateLimit.ts) — the 429 wire copy.
const RELIST_LIMIT_BODY = {
  error: {
    code: "RATE_LIMITED",
    message: "You've reached today's relist limit. Try again tomorrow.",
  },
};

const CARD_A = {
  slug: SLUG_A,
  title: "Hero Sprint pro cycle",
  price: 150000,
  condition: "GOOD",
  negotiable: true,
  hostel: "BH1",
  coverPublicId: null,
  createdAt: "2026-10-30T10:00:00.000Z",
};

const CARD_B = {
  ...CARD_A,
  slug: SLUG_B,
  title: "Cuddle mattress 6x3",
  price: 0,
  condition: "FAIR",
  negotiable: false,
  hostel: "GH",
};

type MineItem = Record<string, unknown>;

/** Mount the hub at its real route; the edit route renders a probe so the Edit
 * navigation target is assertable. `mineItems` backs the mutable /mine payload;
 * `onPatch` answers PATCH /api/listings/:slug/status transition calls. */
function mountMine(
  mineItems: MineItem[],
  deleteStatus = 200,
  onPatch?: (path: string, body: unknown) => Response | Promise<Response>,
) {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === "/api/listings/mine" && init?.method !== "DELETE") {
        return jsonRes({ items: [...mineItems], nextCursor: null });
      }
      if (init?.method === "PATCH" && path.endsWith("/status")) {
        if (onPatch) {
          return await onPatch(path, JSON.parse(String(init.body)));
        }
        return jsonRes(ERROR_BODY, 404);
      }
      if (init?.method === "DELETE" && path === `/api/listings/${SLUG_B}`) {
        if (deleteStatus === 200) {
          const index = mineItems.findIndex(
            (item) => (item as { slug: string }).slug === SLUG_B,
          );
          if (index >= 0) mineItems.splice(index, 1);
          return jsonRes({ ok: true });
        }
        return jsonRes(ERROR_BODY, deleteStatus);
      }
      return jsonRes(ERROR_BODY, 404);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  const render = renderListings(
    <Routes>
      <Route path="/my-listings" element={<MyListingsPage />} />
      <Route
        path="/listings/:slug/edit"
        element={<p data-testid="edit-probe">edit</p>}
      />
    </Routes>,
    { route: "/my-listings", session: "authenticated" },
  );
  return { fetchMock, ...render };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("MyListingsPage — owner grid (S5)", () => {
  it("renders the caller's listings with Edit/Delete owner rows", async () => {
    mountMine([CARD_A, CARD_B]);
    expect(await screen.findByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(screen.getByText("Cuddle mattress 6x3")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Edit" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Delete" })).toHaveLength(2);
  });

  it("Edit navigates to /listings/:slug/edit", async () => {
    mountMine([CARD_A]);
    await screen.findByText("Hero Sprint pro cycle");
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(await screen.findByTestId("edit-probe")).toBeTruthy();
  });
});

describe("MyListingsPage — delete (shared S3 dialog)", () => {
  it("opens the confirm dialog with the contract copy and removes the card after a successful DELETE", async () => {
    const mineItems: MineItem[] = [CARD_A, CARD_B];
    const { fetchMock } = mountMine(mineItems);
    await screen.findByText("Cuddle mattress 6x3");
    const user = userEvent.setup();
    const deleteButtons = screen.getAllByRole("button", { name: "Delete" });
    await user.click(deleteButtons[deleteButtons.length - 1]!); // CARD_B's row
    expect(screen.getByText("Delete this listing?")).toBeTruthy();
    expect(
      screen.getByText(
        `“${CARD_B.title}” will be removed from the marketplace. This can't be undone.`,
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Keep listing" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Delete listing" }));
    // DELETE fired, then the ["my-listings"] refetch drops the card.
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input) === `/api/listings/${SLUG_B}` &&
            init?.method === "DELETE",
        ),
      ).toBe(true),
    );
    await waitFor(() =>
      expect(screen.queryByText("Cuddle mattress 6x3")).toBeNull(),
    );
    // The surviving card stays.
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
  });

  it("keeps the card and mounts the destructive alert on a failed DELETE", async () => {
    const mineItems: MineItem[] = [CARD_A, CARD_B];
    mountMine(mineItems, 500);
    await screen.findByText("Cuddle mattress 6x3");
    const user = userEvent.setup();
    const deleteButtons = screen.getAllByRole("button", { name: "Delete" });
    await user.click(deleteButtons[deleteButtons.length - 1]!);
    await user.click(screen.getByRole("button", { name: "Delete listing" }));
    expect(await screen.findByText("Listing not found.")).toBeTruthy();
    // Never optimistic — both cards are still on the page.
    expect(screen.getByText("Cuddle mattress 6x3")).toBeTruthy();
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
  });
});

describe("MyListingsPage — empty and error states", () => {
  it("renders the S5 empty state copy verbatim with the Post a listing CTA", async () => {
    mountMine([]);
    expect(
      await screen.findByText("You haven't posted anything yet"),
    ).toBeTruthy();
    // Re-pinned onto the EmptyState seam (18-03 re-house) — copy byte-identical.
    expect(document.querySelector('[data-slot="empty-state"]')).not.toBeNull();
    expect(
      screen.getByText(
        "Something in your room you no longer use? Post it in under a minute.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Post a listing" })).toBeTruthy();
  });

  it("re-houses the query failure into ErrorState with the server message as the heading and one Try again (18-03)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === "/api/listings/mine") {
          return jsonRes(ERROR_BODY, 500);
        }
        return jsonRes(ERROR_BODY, 404);
      }),
    );
    renderListings(
      <Routes>
        <Route path="/my-listings" element={<MyListingsPage />} />
      </Routes>,
      { route: "/my-listings", session: "authenticated" },
    );
    expect(await screen.findByText("Listing not found.")).toBeTruthy();
    // Re-pinned onto the ErrorState seam (18-03 re-house) with the WR-03
    // server-message convention: the parsed server message rides the heading
    // slot verbatim, not the fixed cause.
    const errorState = document.querySelector('[data-slot="error-state"]');
    expect(errorState).not.toBeNull();
    expect(errorState!.querySelector("h2")?.textContent).toBe(
      "Listing not found.",
    );
    expect(screen.queryByText("Can't reach the marketplace")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

// UI-08 (18-03): this page passes stampAllStatuses, so every card carries its
// lifecycle stamp — Available joins the render on the D-05 success ink, and
// Reserved stamps in the warning ink (Sold/Archived/Taken-down presence is
// already pinned by the transition + tombstone suites below).
describe("MyListingsPage — lifecycle stamps (UI-08)", () => {
  it("stamps an AVAILABLE row with the success-ink 'Available' stamp", async () => {
    mountMine([{ ...CARD_A, status: "AVAILABLE" }]);
    const stamp = await screen.findByText("Available");
    for (const cls of ["text-success", "bg-background", "rounded-xs"]) {
      expect(stamp.className).toContain(cls);
    }
    // The owner row still renders its transition affordance beside the stamp.
    expect(screen.getByRole("button", { name: "Mark as sold" })).toBeTruthy();
  });

  it("stamps a RESERVED row with the warning-ink 'Reserved' stamp", async () => {
    mountMine([{ ...CARD_A, status: "RESERVED" }]);
    const stamp = await screen.findByText("Reserved");
    for (const cls of ["text-warning", "bg-background", "rounded-xs"]) {
      expect(stamp.className).toContain(cls);
    }
    expect(screen.getByRole("button", { name: "Mark as sold" })).toBeTruthy();
  });
});

// 04-04 status transitions (LIST-05 UI half): the context-aware owner-row
// transition button per the UI-SPEC lifecycle table, Edit gating at SOLD
// (D-04), the absent-status degrade rule, busy states, and the 409/429 alert
// behaviors that make the loser's UI self-correct from server truth.
describe("MyListingsPage — status transitions (04-04)", () => {
  it("renders the lifecycle row button per status and no transition button when status is absent", async () => {
    mountMine([
      { ...CARD_A, status: "AVAILABLE" },
      { ...CARD_B, status: "RESERVED" },
      { ...CARD_A, slug: "third-aa11bb22", title: "Third", status: "SOLD" },
      {
        ...CARD_A,
        slug: "fourth-cc33dd44",
        title: "Fourth",
        status: "ARCHIVED",
      },
    ]);
    await screen.findByText("Hero Sprint pro cycle");
    // AVAILABLE + RESERVED rows -> "Mark as sold" (CircleCheck, target SOLD).
    expect(
      screen.getAllByRole("button", { name: "Mark as sold" }),
    ).toHaveLength(2);
    for (const soldButton of screen.getAllByRole("button", {
      name: "Mark as sold",
    })) {
      expect(
        soldButton.querySelector("svg.lucide-circle-check"),
      ).not.toBeNull();
    }
    // SOLD row -> "Archive listing" (Archive); ARCHIVED row -> "Relist"
    // (ArchiveRestore).
    expect(
      screen.getByRole("button", { name: "Archive listing" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Archive listing" })
        .querySelector("svg.lucide-archive"),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "Relist" })).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Relist" })
        .querySelector("svg.lucide-archive-restore"),
    ).not.toBeNull();
    // Edit hidden ONLY on the SOLD row (D-04) — 3 of 4 rows keep it.
    expect(screen.getAllByRole("button", { name: "Edit" })).toHaveLength(3);
    // Delete unchanged in every status.
    expect(screen.getAllByRole("button", { name: "Delete" })).toHaveLength(4);
    cleanup();
    // Absent optional status -> the Phase 3 row (Edit + Delete, no transition
    // button) — the row degrades, never breaks (E7 partial rule).
    mountMine([CARD_A]);
    await screen.findByText("Hero Sprint pro cycle");
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Mark as sold" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Archive listing" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Relist" })).toBeNull();
  });

  it("PATCHes the status target and re-renders server truth after the refetch — no optimistic flip", async () => {
    const mineItems: MineItem[] = [{ ...CARD_A, status: "AVAILABLE" }];
    let patchBody: unknown = null;
    let releasePatch: () => void = () => {};
    // Deferred PATCH: server truth (status -> SOLD) lands only when released,
    // so the no-optimistic-flip window is assertable deterministically.
    const deferred = new Promise<Response>((resolve) => {
      releasePatch = () => {
        mineItems[0]!.status = "SOLD";
        resolve(jsonRes({ ok: true }));
      };
    });
    const { fetchMock } = mountMine(mineItems, 200, (_path, body) => {
      patchBody = body;
      return deferred;
    });
    await screen.findByText("Hero Sprint pro cycle");
    await userEvent.click(screen.getByRole("button", { name: "Mark as sold" }));
    // In flight: the tapped row shows the busy label, and NO optimistic STATUS
    // flip — the card carries no Sold stamp and keeps its Edit button.
    expect(
      await screen.findByRole("button", { name: "Marking as sold…" }),
    ).toBeTruthy();
    expect(screen.queryByText("Sold")).toBeNull();
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    releasePatch();
    // The ["my-listings"] invalidation refetches; the SOLD row renders the
    // Archive action, the Sold stamp, and NO Edit button (D-04).
    await screen.findByRole("button", { name: "Archive listing" });
    expect(screen.getByText("Sold")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(patchBody).toEqual({ target: "SOLD" });
    expect(
      fetchMock.mock.calls.filter(
        ([input, init]) =>
          String(input) === "/api/listings/mine" && init?.method !== "DELETE",
      ).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("disables the tapped row's button with Loader2 + busy label while pending; other rows stay interactive", async () => {
    let resolvePatch: (res: Response) => void = () => {};
    const deferred = new Promise<Response>((resolve) => {
      resolvePatch = resolve;
    });
    mountMine(
      [
        { ...CARD_A, status: "AVAILABLE" },
        { ...CARD_B, status: "AVAILABLE" },
      ],
      200,
      () => deferred,
    );
    await screen.findByText("Hero Sprint pro cycle");
    await userEvent.click(
      screen.getAllByRole("button", { name: "Mark as sold" })[0]!,
    );
    const busy = await screen.findByRole("button", {
      name: "Marking as sold…",
    });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    expect(busy.querySelector("svg.animate-spin")).not.toBeNull();
    // The OTHER row's button stays enabled (E6).
    expect(
      (
        screen.getByRole("button", {
          name: "Mark as sold",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    resolvePatch(jsonRes({ ok: true }));
    await waitFor(() =>
      expect(screen.queryByText("Marking as sold…")).toBeNull(),
    );
    // Both rows re-render the normal label, enabled.
    expect(
      screen.getAllByRole("button", { name: "Mark as sold" }),
    ).toHaveLength(2);
  });

  it("mounts the server 409 message verbatim and additionally invalidates ['my-listings'] (self-correction)", async () => {
    const mineItems: MineItem[] = [{ ...CARD_A, status: "RESERVED" }];
    const { fetchMock } = mountMine(mineItems, 200, () =>
      jsonRes(CONFLICT_BODY, 409),
    );
    await screen.findByText("Hero Sprint pro cycle");
    await userEvent.click(screen.getByRole("button", { name: "Mark as sold" }));
    // The server's conflict copy renders verbatim in the shared slot.
    expect(
      await screen.findByText("Someone just changed this listing."),
    ).toBeTruthy();
    // The card stays rendered (never optimistically removed/restyled).
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mark as sold" })).toBeTruthy();
    // The additional ["my-listings"] invalidation refetches server truth.
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(
          ([input, init]) =>
            String(input) === "/api/listings/mine" && init?.method !== "DELETE",
        ).length,
      ).toBeGreaterThanOrEqual(2),
    );
  });

  it("renders the relist 429 copy in the shared alert slot", async () => {
    mountMine([{ ...CARD_A, status: "ARCHIVED" }], 200, () =>
      jsonRes(RELIST_LIMIT_BODY, 429),
    );
    await screen.findByText("Hero Sprint pro cycle");
    await userEvent.click(screen.getByRole("button", { name: "Relist" }));
    expect(
      await screen.findByText(
        "You've reached today's relist limit. Try again tomorrow.",
      ),
    ).toBeTruthy();
    // The ARCHIVED card stays rendered with its stamp and Relist affordance.
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(screen.getByText("Archived")).toBeTruthy();
  });
});

// D-09 (06-05): the seller's own moderator-removed rows stay VISIBLE in My
// Listings — stamped by ListingCard from the widened /mine read's marker —
// but render NO owner actions: rowTransition returns null for marker rows
// regardless of status (a tombstone has no status) and Edit/Delete never
// render (both 404 on a tombstone — the UI never offers a dead click). The
// card body (image, price, title, time-ago) renders normally; live rows are
// unchanged.
describe("MyListingsPage — tombstone rows without owner actions (06-05, D-09)", () => {
  it("renders a moderator-removed row with the Taken-down stamp and card body but ZERO owner action buttons", async () => {
    mountMine([{ ...CARD_A, moderatorRemoved: true, status: "AVAILABLE" }]);
    expect(await screen.findByText("Hero Sprint pro cycle")).toBeTruthy();
    // The stamp rides the card from ListingCard.
    expect(screen.getByText("Taken down")).toBeTruthy();
    // The card body renders (price + title visible above).
    expect(screen.getByText("₹1,500")).toBeTruthy();
    // Zero owner actions — no transition, no Edit, no Delete.
    expect(screen.queryByRole("button", { name: "Mark as sold" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Archive listing" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Relist" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("keeps live rows' actions unchanged when the marker is absent", async () => {
    mountMine([{ ...CARD_A, status: "AVAILABLE" }]);
    await screen.findByText("Hero Sprint pro cycle");
    expect(screen.queryByText("Taken down")).toBeNull();
    expect(screen.getByRole("button", { name: "Mark as sold" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
  });
});

// MOTION-03 keepPreviousData (19-01): this surface's key is constant (no
// user-action variable part), so the honest pins are remount/refetch silence:
// pre-seeded data renders with no skeleton, and a held background refetch
// never unmounts the rendered data to a skeleton. Assertions key on skeleton
// DOM presence (isPending semantics), never isLoading.
describe("MyListingsPage — keepPreviousData remount/refetch silence (MOTION-03)", () => {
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
        <Route path="/seed" element={<Link to="/my-listings">enter</Link>} />
        <Route path="/my-listings" element={<MyListingsPage />} />
      </Routes>,
      { route: "/seed", session: "authenticated" },
    );
    // (a) PRE-seed the surface's key on the fresh harness client — before the
    // page ever mounts.
    queryClient.setQueryData(["my-listings"], {
      items: [CARD_A, CARD_B],
      nextCursor: null,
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
      void queryClient.invalidateQueries({ queryKey: ["my-listings"] });
    });
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(screen.getByText("Cuddle mattress 6x3")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(0);
    // The refetch lands server truth; the data swaps in place.
    resolveRefetch(jsonRes({ items: [CARD_A], nextCursor: null }));
    await waitFor(() =>
      expect(screen.queryByText("Cuddle mattress 6x3")).toBeNull(),
    );
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(0);
  });
});

// STATES-03 stale-data label (19-03): the byte-locked muted "Offline — showing
// saved data" row at the data-region top while offline AND the mine query
// holds rendered data (isSuccess), never over skeletons/errors, clearing the
// moment connectivity returns. The offline seam is onlineManager.setOnline —
// the ONE source (19-02's useIsOffline); hygiene resets with setOnline(true)
// in both hooks so offline state never leaks across tests, and every presence
// pin renders data online FIRST, then flips the manager (a query mounted
// already-offline with no cache pauses and holds skeletons).
describe("MyListingsPage — offline stale-data label (19-03, STATES-03)", () => {
  const OFFLINE_LABEL = "Offline — showing saved data";

  beforeEach(() => {
    onlineManager.setOnline(true);
  });

  afterEach(() => {
    cleanup();
    onlineManager.setOnline(true);
  });

  it("shows the byte-locked label above the grid while offline with rendered data, absent while online", async () => {
    mountMine([CARD_A]);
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
        <Route path="/my-listings" element={<MyListingsPage />} />
      </Routes>,
      { route: "/my-listings", session: "authenticated" },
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
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === "/api/listings/mine") {
          return jsonRes(ERROR_BODY, 500);
        }
        return jsonRes(ERROR_BODY, 404);
      }),
    );
    const { container } = renderListings(
      <Routes>
        <Route path="/my-listings" element={<MyListingsPage />} />
      </Routes>,
      { route: "/my-listings", session: "authenticated" },
    );
    expect(await screen.findByText("Listing not found.")).toBeTruthy();
    expect(container.querySelector('[data-slot="error-state"]')).toBeTruthy();
    act(() => {
      onlineManager.setOnline(false);
    });
    expect(screen.queryByText(OFFLINE_LABEL)).toBeNull();
    expect(container.querySelector('[data-slot="error-state"]')).toBeTruthy();
  });

  it("clears the moment connectivity returns — setOnline(true) drops the label while the grid stays", async () => {
    mountMine([CARD_A]);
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

// 20-02 Task 1 (MOTION-02): the delete-confirm pair carries the locked
// enter/exit recipe. jsdom performs no layout — the class list IS the contract.
// Additive pin; zero existing assertions touched.
describe("MyListingsPage — MOTION-02 delete-dialog choreography (20-02)", () => {
  it("the delete pair carries the locked enter/exit recipe", async () => {
    const { fetchMock } = mountMine([CARD_A, CARD_B]);
    void fetchMock;
    await screen.findByText("Cuddle mattress 6x3");
    const user = userEvent.setup();
    const deleteButtons = screen.getAllByRole("button", { name: "Delete" });
    await user.click(deleteButtons[deleteButtons.length - 1]!);
    const dialog = screen.getByRole("dialog");
    const popupClasses = dialog.className;
    for (const cls of [
      "duration-(--motion-enter)",
      "ease-(--ease-standard)",
      "data-open:animate-in",
      "data-open:fade-in",
      "data-open:slide-in-from-bottom-2",
      "data-closed:animate-out",
      "data-closed:fade-out",
      "data-closed:slide-out-to-bottom-2",
      "data-closed:duration-(--motion-exit)",
    ]) {
      expect(popupClasses).toContain(cls);
    }
    const backdropClasses =
      (document.querySelector(`[class*="${["bg", "-black/50"].join("")}"]`)
        ?.className as string) ?? "";
    for (const cls of [
      "duration-(--motion-enter)",
      "ease-(--ease-standard)",
      "data-open:animate-in",
      "data-open:fade-in",
      "data-closed:animate-out",
      "data-closed:fade-out",
      "data-closed:duration-(--motion-exit)",
    ]) {
      expect(backdropClasses).toContain(cls);
    }
  });
});

// 20-03 Task 1 (MOTION-04, TDD RED→GREEN): the delete-confirm button gains the
// Loader2 spinner + aria-busy while the DELETE is in flight — the pending
// affordance ADDS the spinner/attribute, never renames the byte-identical
// "Deleting…" label — and carries NEITHER at rest (the attribute is omitted,
// never falsy). Busy driven by a never-resolving DELETE (the suites' deferred
// idiom); assertions run while the promise is pending.
describe("MyListingsPage — MOTION-04 delete-confirm pending affordance (20-03)", () => {
  it("the delete confirm gains the spinner + aria-busy while busy — neither present at rest", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path === "/api/listings/mine" && init?.method !== "DELETE") {
          return jsonRes({ items: [CARD_A, CARD_B], nextCursor: null });
        }
        if (init?.method === "DELETE" && path === `/api/listings/${SLUG_B}`) {
          return new Promise<Response>(() => {});
        }
        return jsonRes(ERROR_BODY, 404);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    renderListings(
      <Routes>
        <Route path="/my-listings" element={<MyListingsPage />} />
        <Route
          path="/listings/:slug/edit"
          element={<p data-testid="edit-probe">edit</p>}
        />
      </Routes>,
      { route: "/my-listings", session: "authenticated" },
    );
    await screen.findByText("Cuddle mattress 6x3");
    const deleteButtons = screen.getAllByRole("button", { name: "Delete" });
    await user.click(deleteButtons[deleteButtons.length - 1]!);
    const confirm = screen.getByRole("button", { name: "Delete listing" });
    // At rest: no spinner, and NO aria-busy attribute present at all.
    expect(confirm.querySelector("svg.animate-spin")).toBeNull();
    expect(confirm.hasAttribute("aria-busy")).toBe(false);
    await user.click(confirm);
    const busy = screen.getByRole("button", { name: "Deleting…" });
    // While busy: the aria-hidden spinner icon + aria-busy="true".
    const spinner = busy.querySelector("svg.animate-spin");
    expect(spinner).not.toBeNull();
    expect(spinner?.getAttribute("aria-hidden")).toBe("true");
    expect(busy.getAttribute("aria-busy")).toBe("true");
  });
});

// 20-03 Task 2 (MOTION-04): the owner-row transition button carries aria-busy
// while its row's transition is in flight (rowPending) and omits it at rest.
// Additive case; zero existing assertions touched.
describe("MyListingsPage — MOTION-04 owner-row aria-busy (20-03)", () => {
  it("the Mark-as-sold row button carries aria-busy while pending and omits it at rest", async () => {
    let releasePatch!: () => void;
    const mineItems: MineItem[] = [{ ...CARD_A, status: "AVAILABLE" }, CARD_B];
    const deferred = new Promise<Response>((resolve) => {
      releasePatch = () => resolve(jsonRes({ ok: true }));
    });
    mountMine(mineItems, 200, () => deferred);
    await screen.findByText("Hero Sprint pro cycle");
    const rest = screen.getByRole("button", { name: "Mark as sold" });
    expect(rest.hasAttribute("aria-busy")).toBe(false);
    await userEvent.click(rest);
    const busy = screen.getByRole("button", { name: "Marking as sold…" });
    expect(busy.getAttribute("aria-busy")).toBe("true");
    releasePatch();
  });
});
