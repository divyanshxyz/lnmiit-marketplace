import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRecentlyViewed } from "../stores/recentlyViewed";
import { renderListings } from "../test/listings-ui";
import { useSession } from "../stores/session";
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
  viewerRoomId: null, // 05-01 A5 additive detail field — this fixture's viewer holds no room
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
  useSession.setState({ status: "loading", user: null });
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

// 04-04 status lifecycle UI (LIST-05 client half): the semantic status badge,
// the full legal edge set of transition buttons (illegal edges never render),
// busy states, the 409/429 alert behaviors with the self-correction
// invalidation, and the non-AVAILABLE full-page render.

/** Mount with a dedicated PATCH /api/listings/:slug/status responder (the
 * transition endpoint is a distinct path from the detail GET/DELETE stub). */
function mountTransitions(
  detail: unknown,
  patchResponder: () => Response | Promise<Response>,
) {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === `/api/listings/${SLUG}/status` && init?.method === "PATCH") {
        return patchResponder();
      }
      if (path === `/api/listings/${SLUG}`) {
        if (init?.method === "DELETE") return jsonRes({ ok: true });
        return jsonRes(detail);
      }
      return jsonRes(ERROR_BODY, 404);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  const render = renderListings(
    <Routes>
      <Route path="/listings/:slug" element={<ListingDetailPage />} />
    </Routes>,
    { route: `/listings/${SLUG}`, session: "anonymous" },
  );
  return { fetchMock, ...render };
}

describe("ListingDetailPage — semantic status badge (S3.1, 04-04)", () => {
  it.each([
    ["AVAILABLE", "Available", ["bg-secondary"]],
    ["RESERVED", "Reserved", ["border-border"]],
    ["SOLD", "Sold", ["bg-foreground", "text-background"]],
    ["ARCHIVED", "Archived", ["border-border", "text-muted-foreground"]],
  ])(
    "renders the %s badge from the shared label map",
    async (status, label, styleClasses) => {
      mountDetail({ ...DETAIL, status });
      await screen.findByText(DETAIL.title);
      const badge = screen.getByText(label);
      for (const styleClass of styleClasses) {
        expect(badge.className).toContain(styleClass);
      }
    },
  );
});

describe("ListingDetailPage — seller transitions (D-01/D-03, 04-04)", () => {
  it.each([
    [
      "AVAILABLE",
      ["Mark as reserved", "Mark as sold"],
      ["lucide-tag", "lucide-circle-check"],
    ],
    [
      "RESERVED",
      ["Mark as sold", "Mark as available"],
      ["lucide-circle-check", "lucide-undo-2"],
    ],
    [
      "SOLD",
      ["Mark as available", "Archive listing"],
      ["lucide-undo-2", "lucide-archive"],
    ],
    ["ARCHIVED", ["Relist"], ["lucide-archive-restore"]],
  ])(
    "renders exactly the %s edge set for the owner — illegal edges never render",
    async (status, labels, iconClasses) => {
      mountDetail({ ...DETAIL, isOwner: true, status });
      await screen.findByText(DETAIL.title);
      const allLabels = [
        "Mark as reserved",
        "Mark as sold",
        "Mark as available",
        "Archive listing",
        "Relist",
      ];
      for (const label of allLabels) {
        const button = screen.queryByRole("button", { name: label });
        if (labels.includes(label)) {
          expect(button).not.toBeNull();
          expect(
            button!.querySelector(`svg.${iconClasses[labels.indexOf(label)]}`),
          ).not.toBeNull();
        } else {
          expect(button).toBeNull();
        }
      }
      // Edit hidden iff SOLD (D-04); Delete unchanged in every status.
      if (status === "SOLD") {
        expect(
          screen.queryByRole("button", { name: "Edit listing" }),
        ).toBeNull();
      } else {
        expect(
          screen.getByRole("button", { name: "Edit listing" }),
        ).toBeTruthy();
      }
      expect(
        screen.getByRole("button", { name: "Delete listing" }),
      ).toBeTruthy();
    },
  );

  it("disables EVERY transition button while one is pending; the pending one shows Loader2 + its busy label", async () => {
    let resolvePatch: () => void = () => {};
    const deferred = new Promise<Response>((resolve) => {
      resolvePatch = () => resolve(jsonRes({ ok: true }));
    });
    mountTransitions({ ...DETAIL, isOwner: true }, () => deferred);
    await screen.findByText(DETAIL.title);
    await userEvent.click(
      screen.getByRole("button", { name: "Mark as reserved" }),
    );
    const busy = await screen.findByRole("button", {
      name: "Marking as reserved…",
    });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    expect(busy.querySelector("svg.animate-spin")).not.toBeNull();
    // The sibling transition button disables too — double-submit impossible.
    expect(
      (
        screen.getByRole("button", {
          name: "Mark as sold",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    // No optimistic flip: the badge still reads Available while in flight.
    expect(screen.queryByText("Reserved")).toBeNull();
    resolvePatch();
    await waitFor(() =>
      expect(screen.queryByText("Marking as reserved…")).toBeNull(),
    );
  });

  it("invalidates the full server-truth set on success", async () => {
    const { queryClient } = mountTransitions({ ...DETAIL, isOwner: true }, () =>
      jsonRes({ ok: true }),
    );
    await screen.findByText(DETAIL.title);
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    await userEvent.click(
      screen.getByRole("button", { name: "Mark as reserved" }),
    );
    await waitFor(() => expect(invalidateSpy).toHaveBeenCalled());
    const keys = invalidateSpy.mock.calls.map(
      (call) => (call[0] as { queryKey: readonly unknown[] }).queryKey,
    );
    expect(keys).toContainEqual(["listing", SLUG]);
    expect(keys).toContainEqual(["my-listings"]);
    expect(keys).toContainEqual(["favorites"]);
    expect(keys).toContainEqual(["listings"]);
  });

  it("mounts the server 409 message verbatim and additionally invalidates (the loser's UI self-corrects)", async () => {
    const { queryClient } = mountTransitions(
      { ...DETAIL, isOwner: true, status: "RESERVED" },
      () =>
        jsonRes(
          {
            error: {
              code: "CONFLICT",
              message: "Someone just marked this sold.",
            },
          },
          409,
        ),
    );
    await screen.findByText(DETAIL.title);
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    await userEvent.click(screen.getByRole("button", { name: "Mark as sold" }));
    // The server's conflict copy renders verbatim above the owner actions.
    expect(
      await screen.findByText("Someone just marked this sold."),
    ).toBeTruthy();
    // The listing stays rendered (never optimistically flipped).
    expect(screen.getByText(DETAIL.title)).toBeTruthy();
    expect(screen.getByText("Reserved")).toBeTruthy();
    // The additional invalidation re-renders server truth.
    await waitFor(() => expect(invalidateSpy).toHaveBeenCalled());
    const keys = invalidateSpy.mock.calls.map(
      (call) => (call[0] as { queryKey: readonly unknown[] }).queryKey,
    );
    expect(keys).toContainEqual(["listing", SLUG]);
    expect(keys).toContainEqual(["my-listings"]);
    expect(keys).toContainEqual(["favorites"]);
    expect(keys).toContainEqual(["listings"]);
  });

  it("renders the relist-limit copy on a 429 Relist (E10)", async () => {
    mountTransitions({ ...DETAIL, isOwner: true, status: "ARCHIVED" }, () =>
      jsonRes(
        {
          error: {
            code: "RATE_LIMITED",
            message: "You've reached today's relist limit. Try again tomorrow.",
          },
        },
        429,
      ),
    );
    await screen.findByText(DETAIL.title);
    await userEvent.click(screen.getByRole("button", { name: "Relist" }));
    expect(
      await screen.findByText(
        "You've reached today's relist limit. Try again tomorrow.",
      ),
    ).toBeTruthy();
    expect(screen.getByText(DETAIL.title)).toBeTruthy();
  });

  it("renders the full page for a non-AVAILABLE payload (not the gone state, E12)", async () => {
    mountDetail({ ...DETAIL, status: "SOLD" });
    await screen.findByText(DETAIL.title);
    expect(screen.getByText("Sold")).toBeTruthy();
    expect(screen.getByText("₹1,500")).toBeTruthy();
    expect(
      screen.queryByText(
        "This listing is no longer available. It may have been deleted.",
      ),
    ).toBeNull();
  });
});

// 04-05 D-07 Save control (S3.2): beside the price, hidden for the owner,
// "Save listing" / "Saved" states over the shared optimistic toggle, disabled
// while the favorites snapshot loads or has failed (E3), and the E3
// snapshot-failure Alert with Try again.
describe("ListingDetailPage — Save control (S3.2, 04-05)", () => {
  it("hides the Save control for the owner and shows it for non-owners", async () => {
    mountDetail({ ...DETAIL, isOwner: true });
    await screen.findByText(DETAIL.title);
    expect(screen.queryByRole("button", { name: "Save listing" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Saved" })).toBeNull();
    cleanup();
    mountDetail();
    expect(
      await screen.findByRole("button", { name: "Save listing" }),
    ).toBeTruthy();
  });

  it("toggles to 'Saved' optimistically — no busy label swap, no double-fire while pending", async () => {
    let resolvePost: (res: Response) => void = () => {};
    const deferredPost = new Promise<Response>((resolve) => {
      resolvePost = resolve;
    });
    const savedSlugs = new Set<string>();
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path === "/api/favorites/ids") {
          return jsonRes({ slugs: [...savedSlugs] });
        }
        if (path === `/api/favorites/${SLUG}` && init?.method === "POST") {
          return deferredPost.then(() => {
            savedSlugs.add(SLUG);
            return jsonRes({ ok: true });
          });
        }
        if (path === `/api/listings/${SLUG}`) return jsonRes(DETAIL);
        return jsonRes(ERROR_BODY, 404);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    renderListings(
      <Routes>
        <Route path="/listings/:slug" element={<ListingDetailPage />} />
      </Routes>,
      { route: `/listings/${SLUG}`, session: "authenticated" },
    );
    const save = await screen.findByRole("button", { name: "Save listing" });
    // The control renders disabled while the ids snapshot is in flight; wait
    // for it to settle before tapping.
    await waitFor(() =>
      expect((save as HTMLButtonElement).disabled).toBe(false),
    );
    await userEvent.click(save);
    // Optimistic: the label flips to "Saved" while the POST is in flight and
    // the button disables — the optimistic state IS the feedback (E3/E14).
    const savedButton = await screen.findByRole("button", { name: "Saved" });
    expect((savedButton as HTMLButtonElement).disabled).toBe(true);
    expect(
      fetchMock.mock.calls.some(
        ([input, init]) =>
          String(input) === `/api/favorites/${SLUG}` && init?.method === "POST",
      ),
    ).toBe(true);
    resolvePost(jsonRes({ ok: true }));
    await waitFor(() =>
      expect((savedButton as HTMLButtonElement).disabled).toBe(false),
    );
    expect(screen.getByRole("button", { name: "Saved" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save listing" })).toBeNull();
  });

  it("renders 'Save listing' disabled while the favorites snapshot loads (E3)", async () => {
    let resolveIds!: (res: Response) => void;
    const deferredIds = new Promise<Response>((resolve) => {
      resolveIds = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const path = String(input);
        if (path === "/api/favorites/ids") return deferredIds;
        if (path === `/api/listings/${SLUG}`) return jsonRes(DETAIL);
        return jsonRes(ERROR_BODY, 404);
      }),
    );
    renderListings(
      <Routes>
        <Route path="/listings/:slug" element={<ListingDetailPage />} />
      </Routes>,
      { route: `/listings/${SLUG}`, session: "authenticated" },
    );
    const save = await screen.findByRole("button", { name: "Save listing" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    resolveIds(jsonRes({ slugs: [] }));
    await waitFor(() =>
      expect((save as HTMLButtonElement).disabled).toBe(false),
    );
  });

  it("on snapshot failure mounts the page-level Alert + Try again and leaves the control disabled in the 'Save listing' state (E3)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const path = String(input);
        if (path === "/api/favorites/ids") {
          return jsonRes({ error: { code: "INTERNAL", message: "boom" } }, 500);
        }
        if (path === `/api/listings/${SLUG}`) return jsonRes(DETAIL);
        return jsonRes(ERROR_BODY, 404);
      }),
    );
    renderListings(
      <Routes>
        <Route path="/listings/:slug" element={<ListingDetailPage />} />
      </Routes>,
      { route: `/listings/${SLUG}`, session: "authenticated" },
    );
    expect(
      await screen.findByText(
        "Can't reach the marketplace. Check your connection and try again.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    const save = screen.getByRole("button", {
      name: "Save listing",
    }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    // The listing itself renders normally.
    expect(screen.getByText(DETAIL.title)).toBeTruthy();
  });
});
