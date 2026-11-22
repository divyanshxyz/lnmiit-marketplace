import type { SessionUser } from "@lnm/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRecentlyViewed } from "../stores/recentlyViewed";
import { renderListings, SESSION_USER } from "../test/listings-ui";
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
  id: "listing-hero-1", // 05-04: the detail wire carries the DB id (the Chat CTA's create-or-return POST)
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
    // Phase 6 (SAFE-01, 06-01): the detail wire now carries the seller DB id (the Report-seller target)
    id: "seller-fixture-1",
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
    const counter = screen.getByText("1 / 3");
    expect(counter).toBeTruthy();
    // 10-05 (10-UI-SPEC §Typography figures rule): the gallery counter rides
    // mono tabular figures.
    expect(counter.className).toContain("font-mono");
    expect(counter.className).toContain("tabular-nums");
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

  it("renders the facts block: price, two-line-max title, status + chips, posted/edited/negotiable line", async () => {
    mountDetail({
      ...DETAIL,
      updatedAt: "2026-10-31T08:00:00.000Z", // differs → "· edited"
    });
    await screen.findByText(DETAIL.title);
    const price = screen.getByText("₹1,500");
    expect(price).toBeTruthy();
    // 10-05 (10-UI-SPEC §Typography): the detail price is THE display element —
    // 28px Geist Mono 600 tabular figures.
    expect(price.className).toContain("font-mono");
    expect(price.className).toContain("tabular-nums");
    expect(screen.getByText("Available")).toBeTruthy();
    expect(screen.getByText("Good")).toBeTruthy();
    expect(screen.getByText("Cycles")).toBeTruthy();
    // BH1 renders twice: the facts hostel badge AND the seller-card badge.
    expect(screen.getAllByText("BH1").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/posted .* · edited/)).toBeTruthy();
    // 10-05 re-pin (UI-02 — quiet text, never a badge): "Negotiable" left the
    // chips row; the posted line composes posted + edited + negotiable.
    expect(screen.getByText(/· Negotiable/)).toBeTruthy();
    cleanup();
    mountDetail({ ...DETAIL, negotiable: false });
    await screen.findByText(DETAIL.title);
    // Only-when-set: no negotiable fragment on the posted line, no badge.
    expect(screen.queryByText(/· Negotiable/)).toBeNull();
    expect(screen.queryByText("Negotiable")).toBeNull();
  });

  it("dims the SOLD gallery main image while the thumbs stay undimmed (10-UI-SPEC §Color SOLD dimming)", async () => {
    const { container } = mountDetail({ ...DETAIL, status: "SOLD" });
    await screen.findByText(DETAIL.title);
    // The main image dims to opacity-60 (opacity only — motion-safe, both
    // themes); the stamp is a sibling overlay and stays full-contrast. The
    // pin is TOKEN-level (className split) so a broken template concat that
    // glues the utility onto the neighbor class can never pass as a substring.
    const mainImg = container.querySelector("main img");
    expect(mainImg?.className.split(/\s+/)).toContain("opacity-60");
    // Navigation chrome stays undimmed.
    const thumbs = container.querySelectorAll(
      'button[aria-label^="View image"] img',
    );
    expect(thumbs.length).toBe(3);
    for (const thumb of thumbs) {
      expect(thumb.className.split(/\s+/)).not.toContain("opacity-60");
    }
  });

  // 3bff26a shipped the click-to-enlarge zoom dialog test-pending — this test
  // closes that gap: the main image is the trigger, the dialog mirrors the
  // ACTIVE image (title counter + enlarged alt + src), and Close dismisses it.
  it("opens the click-to-enlarge zoom dialog from the main image, mirrors the active image, and closes it (3bff26a)", async () => {
    mountDetail();
    await screen.findByText(DETAIL.title);
    // No dialog before the tap: no enlarged preview, no close control.
    expect(screen.queryByAltText(/enlarged image/)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Close enlarged preview" }),
    ).toBeNull();
    // The main image button is the enlarge trigger.
    await userEvent.click(
      screen.getByRole("button", { name: "Enlarge image" }),
    );
    // The dialog title composes the listing title + the live position counter.
    expect(screen.getByText("Hero Sprint pro cycle (1 / 3)")).toBeTruthy();
    const enlarged = screen.getByAltText(
      "Hero Sprint pro cycle - enlarged image 1 of 3",
    );
    expect(enlarged.getAttribute("src")).toContain("listings/cover01");
    // Close dismisses the dialog (the portal content unmounts).
    await userEvent.click(
      screen.getByRole("button", { name: "Close enlarged preview" }),
    );
    expect(screen.queryByAltText(/enlarged image/)).toBeNull();
    // Re-opening after switching the active thumb mirrors the NEW image —
    // the dialog rides the same active-index state as the main image.
    await userEvent.click(screen.getByRole("button", { name: "View image 2" }));
    await userEvent.click(
      screen.getByRole("button", { name: "Enlarge image" }),
    );
    expect(screen.getByText("Hero Sprint pro cycle (2 / 3)")).toBeTruthy();
    expect(
      screen
        .getByAltText("Hero Sprint pro cycle - enlarged image 2 of 3")
        .getAttribute("src"),
    ).toContain("listings/second02");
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
  it("renders the EmptyState gone state with 'Back to feed' for a 404 slug", async () => {
    mountDetail(ERROR_BODY, 404);
    // 10-05 re-pin: the gone state re-housed into the EmptyState geometry —
    // the GONE copy split into heading + body (the combined string no longer
    // renders anywhere), the outline "Back to feed" CTA preserved.
    expect(
      await screen.findByText("This listing is no longer available"),
    ).toBeTruthy();
    expect(screen.getByText("It may have been deleted.")).toBeTruthy();
    expect(document.querySelector('[data-slot="empty-state"]')).not.toBeNull();
    expect(screen.getByRole("button", { name: "Back to feed" })).toBeTruthy();
  });

  it("renders the page-scope ErrorState with Try again on a non-404 failure", async () => {
    mountDetail(ERROR_BODY, 500);
    // 10-05 re-pin: the page fetch failure re-housed into the ErrorState
    // geometry — the split cause/next-step copy (the combined string stays
    // the ROW-level Alert consumers') and the ONE "Try again".
    expect(await screen.findByText("Can't reach the marketplace")).toBeTruthy();
    expect(
      screen.getByText("Check your connection and try again."),
    ).toBeTruthy();
    expect(document.querySelector('[data-slot="error-state"]')).not.toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("ListingDetailPage — seller card trust moment (10-UI-SPEC §4, UI-06)", () => {
  it("renders the Verified stamp beside the name, unconditionally", async () => {
    mountDetail();
    await screen.findByText(DETAIL.title);
    // The one sanctioned seller-trust moment (the 09 spec): every seller is a
    // verified LNMIIT member — the platform guarantee, never an earned metric.
    // Pin: the 2px stamp signature with the primary ink + verified glow,
    // inside the SAME wrap row as the name.
    const badge = screen.getByText("Verified");
    expect(badge.className).toContain("badge-verified-glow");
    expect(badge.className).toContain("text-primary");
    expect(badge.className).toContain("rounded-xs");
    const row = badge.parentElement;
    expect(row?.textContent).toContain("Test Student");
    cleanup();
    // Unconditional: the owner's own seller card carries it too.
    mountDetail({ ...DETAIL, isOwner: true });
    await screen.findByText(DETAIL.title);
    expect(screen.getByText("Verified")).toBeTruthy();
  });

  it("keeps the seller-card null-field omission and the Student displayName fallback (E6/E5)", async () => {
    mountDetail({
      ...DETAIL,
      seller: {
        ...DETAIL.seller,
        displayName: null,
        hostel: null,
        batch: null,
      },
    });
    await screen.findByText(DETAIL.title);
    // E5: the generic campus identity fallback — never an empty name shell.
    expect(screen.getByText("Student")).toBeTruthy();
    // E6: null badge fields are OMITTED entirely — no placeholder chips. The
    // facts block still renders the LISTING's hostel badge, so the omission
    // is asserted inside the seller card (the page's only Card).
    const card = document.querySelector('[data-slot="card"]');
    expect(card).not.toBeNull();
    expect(within(card as HTMLElement).queryByText("BH1")).toBeNull();
    expect(within(card as HTMLElement).queryByText("2023–27")).toBeNull();
    expect(within(card as HTMLElement).getByText(/Member since/)).toBeTruthy();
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
    await screen.findByText("This listing is no longer available");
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
    ["AVAILABLE", "Available", ["text-success"]],
    ["RESERVED", "Reserved", ["text-warning"]],
    ["SOLD", "Sold", ["bg-foreground", "text-background"]],
    ["ARCHIVED", "Archived", ["text-muted-foreground"]],
  ])(
    "renders the %s stamp from the shared label map with the semantic ink set",
    async (status, label, styleClasses) => {
      mountDetail({ ...DETAIL, status });
      await screen.findByText(DETAIL.title);
      const badge = screen.getByText(label);
      // 10-05 re-pin (10-UI-SPEC §Color semantic stamp ink set): every stamp
      // rides the 10-01 stamp variant — the 2px rounded-xs ink signature, no
      // legibility backdrop on detail (detail stamps ride on paper).
      expect(badge.className).toContain("rounded-xs");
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
    // The gone state's split copy is absent (both strings pinned).
    expect(
      screen.queryByText("This listing is no longer available"),
    ).toBeNull();
    expect(screen.queryByText("It may have been deleted.")).toBeNull();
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

// ---------------------------------------------------------------------------
// 05-04 S3 amendment (D-09): the ONE buyer Chat CTA — placement after the
// facts block, before Description; the three-clause visibility rule (NOT the
// owner AND (AVAILABLE OR viewerRoomId)); the RequireAuth target rule at tap
// time (authenticated -> start-or-return POST /api/chats -> /chats/:roomId;
// needs-profile -> /auth/profile; anonymous -> /auth); no CTA on skeletons or
// in the error state; no dead click when no room can exist.
// ---------------------------------------------------------------------------

/** Mount with a dedicated POST /api/chats responder and probe routes for every
 * startChat navigation target. Sets the session store directly so the
 * needs-profile variant is reachable (renderListings' union excludes it). */
function mountForChat(
  detail: unknown,
  session: "anonymous" | "authenticated" | "needs-profile",
  chatsResponder: () => Response | Promise<Response> = () =>
    jsonRes({ id: "room-9" }),
) {
  useSession.setState({
    status: session,
    user: session === "anonymous" ? null : SESSION_USER,
  });
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === "/api/chats" && init?.method === "POST") {
        return chatsResponder();
      }
      if (path === `/api/listings/${SLUG}`) return jsonRes(detail);
      if (path === "/api/favorites/ids" && session === "authenticated") {
        return jsonRes({ slugs: [] });
      }
      return jsonRes(ERROR_BODY, 404);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/listings/${SLUG}`]}>
        <Routes>
          <Route path="/listings/:slug" element={<ListingDetailPage />} />
          <Route path="/chats/:roomId" element={<div>room-probe</div>} />
          <Route path="/auth" element={<div>auth-probe</div>} />
          <Route path="/auth/profile" element={<div>profile-probe</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { fetchMock };
}

describe("ListingDetailPage — Chat CTA visibility (S3 amendment, 05-04)", () => {
  it("renders for an anonymous non-owner on an AVAILABLE listing and the tap follows the 03 D-03 auth redirect", async () => {
    const { fetchMock } = mountForChat(DETAIL, "anonymous");
    const cta = await screen.findByRole("button", { name: "Chat" });
    expect(cta.querySelector("svg.lucide-message-circle")).not.toBeNull();
    await userEvent.click(cta);
    expect(await screen.findByText("auth-probe")).toBeTruthy();
    // The visitor tap never fires the create-or-return POST.
    expect(
      fetchMock.mock.calls.some(
        ([input, init]) =>
          String(input) === "/api/chats" && init?.method === "POST",
      ),
    ).toBe(false);
  });

  it("renders for an authenticated non-owner on an AVAILABLE listing and the tap start-or-returns into the returned room", async () => {
    const { fetchMock } = mountForChat(DETAIL, "authenticated");
    const cta = await screen.findByRole("button", { name: "Chat" });
    // Placement contract: the CTA sits after the facts block and before the
    // Description section (the S3 amendment).
    const descriptionLabel = screen.getByText("Description");
    expect(
      cta.compareDocumentPosition(descriptionLabel) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await userEvent.click(cta);
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input) === "/api/chats" && init?.method === "POST",
        ),
      ).toBe(true),
    );
    expect(await screen.findByText("room-probe")).toBeTruthy();
  });

  it("renders for an authenticated non-owner on a RESERVED listing they already hold a room on, and the tap round-trips: POST carries the listing id → lands in the returned room (D-04's UI consequence, gap 2/CR-01 closure)", async () => {
    const { fetchMock } = mountForChat(
      { ...DETAIL, status: "RESERVED", viewerRoomId: "room-9" },
      "authenticated",
    );
    expect(await screen.findByRole("button", { name: "Chat" })).toBeTruthy();
    // ...and the tap start-or-returns into the EXISTING room — the full
    // RESERVED-branch round trip (D-09/S3 amendment, 05-04 truth 10): the POST
    // body carries the listing's DB id (DETAIL.id — the input the server's
    // existing-room lookup keys on, the 05-01 additive wire decision)...
    await userEvent.click(screen.getByRole("button", { name: "Chat" }));
    await waitFor(() => {
      const chatPost = fetchMock.mock.calls.find(
        ([input, init]) =>
          String(input) === "/api/chats" && init?.method === "POST",
      );
      expect(chatPost).toBeTruthy();
      expect(JSON.parse(String(chatPost![1]?.body))).toEqual({
        listingId: "listing-hero-1",
      });
    });
    // ...and navigation landed on the room probe — the tap used the
    // POST-returned room id (/chats/:roomId), never a page-level 409 alert.
    expect(await screen.findByText("room-probe")).toBeTruthy();
  });

  it("renders for a needs-profile non-owner and the tap lands on /auth/profile (the RequireAuth target rule)", async () => {
    mountForChat(DETAIL, "needs-profile");
    await userEvent.click(await screen.findByRole("button", { name: "Chat" }));
    expect(await screen.findByText("profile-probe")).toBeTruthy();
  });

  it("renders NO CTA for the owner (D-09)", async () => {
    mountForChat({ ...DETAIL, isOwner: true }, "authenticated");
    await screen.findByText(DETAIL.title);
    expect(screen.queryByRole("button", { name: "Chat" })).toBeNull();
  });

  it.each(["RESERVED", "SOLD"] as const)(
    "renders NO CTA for a roomless non-owner on a %s listing (no dead click)",
    async (status) => {
      mountForChat({ ...DETAIL, status }, "authenticated");
      await screen.findByText(DETAIL.title);
      expect(screen.queryByRole("button", { name: "Chat" })).toBeNull();
    },
  );

  it("renders NO CTA in the error state (never a CTA from stale or missing data)", async () => {
    mountDetail(ERROR_BODY, 500);
    expect(await screen.findByText("Can't reach the marketplace")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Chat" })).toBeNull();
  });

  it("never renders on the detail skeleton (loading renders the skeleton only)", async () => {
    let release!: (res: Response) => void;
    const deferred = new Promise<Response>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => deferred),
    );
    renderListings(
      <Routes>
        <Route path="/listings/:slug" element={<ListingDetailPage />} />
      </Routes>,
      { route: `/listings/${SLUG}`, session: "authenticated" },
    );
    // While the detail query is in flight: the skeleton, never a CTA.
    expect(screen.queryByRole("button", { name: "Chat" })).toBeNull();
    release(jsonRes(DETAIL));
    // The CTA exists only once the detail resolves — never before.
    expect(await screen.findByRole("button", { name: "Chat" })).toBeTruthy();
  });

  it("mounts the page-level alert with the server message when the create-or-return POST fails, and keeps the CTA retryable", async () => {
    const { fetchMock } = mountForChat(
      { ...DETAIL, status: "RESERVED", viewerRoomId: "room-9" },
      "authenticated",
      () =>
        jsonRes(
          {
            error: {
              code: "CONFLICT",
              message:
                "That didn't go through — the listing is currently reserved.",
            },
          },
          409,
        ),
    );
    await userEvent.click(await screen.findByRole("button", { name: "Chat" }));
    expect(
      await screen.findByText(
        "That didn't go through — the listing is currently reserved.",
      ),
    ).toBeTruthy();
    // No navigation — the viewer stays on the detail page with the CTA up.
    expect(screen.queryByText("room-probe")).toBeNull();
    expect(screen.getByRole("button", { name: "Chat" })).toBeTruthy();
    expect(
      fetchMock.mock.calls.some(
        ([input, init]) =>
          String(input) === "/api/chats" && init?.method === "POST",
      ),
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 06-04 S-report (SAFE-01 client half): the two detail report triggers —
// fixed labels over the shared ReportDialog, owner exclusion, the D-07
// visitor redirect (the 03-03 pattern, { from } state carried), the
// server-truth "Reported" state over the per-target open-report queries
// (never an optimistic flip), and the D-15 "Safety tips" link riding the
// fetched page.
// ---------------------------------------------------------------------------

/** Auth probe surfacing the router state — the D-07 { from } carry. */
function AuthStateProbe() {
  const location = useLocation();
  return <div>auth-probe:{JSON.stringify(location.state)}</div>;
}

/** Mount for the report-trigger cases: authenticated/anonymous session, the
 * reports seams (per-target state read + POST) plus the detail GET, and
 * probe routes for the redirect targets. */
function mountReports(
  detail: unknown,
  session: "anonymous" | "authenticated",
  stateResponder: (url: URL) => Response = () => jsonRes({ open: false }),
) {
  useSession.setState({
    status: session,
    user: session === "anonymous" ? null : SESSION_USER,
  });
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.startsWith("/api/reports/state")) {
        return stateResponder(new URL(path, "http://localhost"));
      }
      if (path === "/api/reports" && init?.method === "POST") {
        return jsonRes({ ok: true });
      }
      if (path === `/api/listings/${SLUG}`) return jsonRes(detail);
      if (path === "/api/favorites/ids" && session === "authenticated") {
        return jsonRes({ slugs: [] });
      }
      return jsonRes(ERROR_BODY, 404);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/listings/${SLUG}`]}>
        <Routes>
          <Route path="/listings/:slug" element={<ListingDetailPage />} />
          <Route path="/auth" element={<AuthStateProbe />} />
          <Route path="/auth/profile" element={<div>profile-probe</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { fetchMock, queryClient };
}

describe("ListingDetailPage — report triggers (S-report, 06-04)", () => {
  it("renders both triggers with their fixed labels for a member and opens the shared dialog", async () => {
    const { fetchMock } = mountReports(DETAIL, "authenticated");
    expect(
      await screen.findByRole("button", { name: "Report listing" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Report seller" })).toBeTruthy();
    // The listing trigger opens the SHARED dialog (mount-per-open); Discard
    // closes it without submitting.
    await userEvent.click(
      screen.getByRole("button", { name: "Report listing" }),
    );
    expect(screen.getByText("Reason")).toBeTruthy();
    expect(
      screen.getByPlaceholderText("What happened? (optional)"),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Discard report" }),
    );
    await waitFor(() => expect(screen.queryByText("Reason")).toBeNull());
    expect(
      fetchMock.mock.calls.some(
        ([input, init]) =>
          String(input) === "/api/reports" && init?.method === "POST",
      ),
    ).toBe(false);
  });

  it("renders NEITHER trigger for the owner (an owner has Delete, not a self-report); the Safety link stays", async () => {
    mountReports({ ...DETAIL, isOwner: true }, "authenticated");
    await screen.findByText(DETAIL.title);
    expect(screen.queryByRole("button", { name: "Report listing" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Report seller" })).toBeNull();
    // The D-15 Safety link renders for everyone — owner included.
    expect(screen.getByRole("link", { name: /Safety tips/ })).toBeTruthy();
  });

  it("renders the muted disabled 'Reported' state from the open-report query and re-arms from server truth — never an optimistic flip", async () => {
    let listingStateCalls = 0;
    const { queryClient } = mountReports(DETAIL, "authenticated", (url) => {
      // The LISTING target starts reported; the invalidation refetch answers
      // open:false (the admin actioned it). The USER target stays open:false
      // — per-target independence.
      if (url.searchParams.get("targetType") === "LISTING") {
        listingStateCalls += 1;
        return jsonRes({ open: listingStateCalls === 1 });
      }
      return jsonRes({ open: false });
    });
    await screen.findByText(DETAIL.title);
    const reported = await screen.findByRole("button", { name: "Reported" });
    expect((reported as HTMLButtonElement).disabled).toBe(true);
    expect(reported.className).toContain("text-muted-foreground");
    expect(screen.queryByRole("button", { name: "Report listing" })).toBeNull();
    // The listing's open report does NOT mute the seller trigger (distinct
    // targets — D-08 per-target keys).
    expect(
      (
        screen.getByRole("button", {
          name: "Report seller",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    // The invalidated query returns false -> the trigger re-arms from the
    // refetch — the same key the dialog's settle invalidation fires.
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["reports", "state"] });
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Report listing" }),
      ).toBeTruthy(),
    );
    expect(screen.queryByRole("button", { name: "Reported" })).toBeNull();
    expect(listingStateCalls).toBe(2);
  });

  it("renders for a visitor and the tap navigates to /auth carrying the from state — no dialog, no POST", async () => {
    const { fetchMock } = mountReports(DETAIL, "anonymous");
    const trigger = await screen.findByRole("button", {
      name: "Report listing",
    });
    await userEvent.click(trigger);
    expect(await screen.findByText(/auth-probe:/)).toBeTruthy();
    expect(
      screen.getByText(`auth-probe:{"from":"/listings/${SLUG}"}`),
    ).toBeTruthy();
    expect(
      fetchMock.mock.calls.some(
        ([input, init]) =>
          String(input) === "/api/reports" && init?.method === "POST",
      ),
    ).toBe(false);
  });

  it("renders the 'Safety tips' link with the fetched page and never on the skeleton", async () => {
    let release!: (res: Response) => void;
    const deferredDetail = new Promise<Response>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => deferredDetail),
    );
    renderListings(
      <Routes>
        <Route path="/listings/:slug" element={<ListingDetailPage />} />
      </Routes>,
      { route: `/listings/${SLUG}`, session: "authenticated" },
    );
    // While pending: the skeleton only — the link rides the fetched page
    // (never renders from stale or missing data).
    expect(screen.queryByRole("link", { name: /Safety tips/ })).toBeNull();
    release(jsonRes(DETAIL));
    const link = await screen.findByRole("link", { name: /Safety tips/ });
    expect(link.getAttribute("href")).toBe("/safety");
  });
});

// ---------------------------------------------------------------------------
// 06-05 D-03 (S-admin direct action): the admin Take-down block on listing
// detail — rendered ONLY for an admin NON-owner (a sibling condition along
// isOwner; an admin-owner has Delete), after the seller card / Safety link
// with its own Separator, opening the SAME confirm dialog the queue uses.
// The post-invalidation refetch 404s and the established no-longer-available
// state renders — that tombstone page IS the success feedback. Report
// triggers stay visible to admins (no special-casing).
// ---------------------------------------------------------------------------

/** Mount for the admin-block cases: an ADMIN (or overridden) session over the
 * detail seam, where the first detail GET serves the listing and the
 * post-takedown invalidation refetch 404s (the tombstone). */
function mountAdminTakeDown(
  detail: unknown,
  user: SessionUser = { ...SESSION_USER, role: "ADMIN" },
) {
  useSession.setState({ status: "authenticated", user });
  let detailReads = 0;
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === `/api/listings/${SLUG}` && init?.method === undefined) {
        detailReads += 1;
        return detailReads === 1 ? jsonRes(detail) : jsonRes(ERROR_BODY, 404);
      }
      if (
        init?.method === "POST" &&
        path === `/api/admin/listings/${(detail as { id: string }).id}/takedown`
      ) {
        return jsonRes({ ok: true });
      }
      if (path.startsWith("/api/reports/state")) {
        return jsonRes({ open: false });
      }
      if (path === "/api/favorites/ids") return jsonRes({ slugs: [] });
      return jsonRes(ERROR_BODY, 404);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/listings/${SLUG}`]}>
        <Routes>
          <Route path="/listings/:slug" element={<ListingDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { fetchMock, queryClient };
}

describe("ListingDetailPage — admin Take-down block (06-05, D-03)", () => {
  it("renders the block with its own Separator for an ADMIN non-owner, and report triggers stay visible", async () => {
    mountAdminTakeDown(DETAIL);
    expect(await screen.findByText(DETAIL.title)).toBeTruthy();
    // The destructive direct-action button, after the Safety link.
    expect(
      screen.getByRole("button", { name: "Take down listing" }),
    ).toBeTruthy();
    // The block's own Separator — a member (non-owner) page renders none.
    expect(document.querySelector('[data-slot="separator"]')).not.toBeNull();
    // Admins are members — the report triggers stay (no special-casing).
    expect(screen.getByRole("button", { name: "Report listing" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Report seller" })).toBeTruthy();
  });

  it("renders NO Take-down block for a member or the owner; the owner keeps their own owner-actions block", async () => {
    mountAdminTakeDown(DETAIL, SESSION_USER);
    expect(await screen.findByText(DETAIL.title)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Take down listing" }),
    ).toBeNull();
    expect(document.querySelector('[data-slot="separator"]')).toBeNull();
    cleanup();
    // The owner sees their owner-actions block as today (even when the owner
    // is themselves an admin — the two blocks are mutually exclusive).
    useSession.setState({
      status: "authenticated",
      user: { ...SESSION_USER, role: "ADMIN" },
    });
    const ownerFetch = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === `/api/listings/${SLUG}`)
        return jsonRes({ ...DETAIL, isOwner: true });
      if (path.startsWith("/api/reports/state"))
        return jsonRes({ open: false });
      if (path === "/api/favorites/ids") return jsonRes({ slugs: [] });
      return jsonRes(ERROR_BODY, 404);
    });
    vi.stubGlobal("fetch", ownerFetch);
    render(
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: { queries: { retry: false } },
          })
        }
      >
        <MemoryRouter initialEntries={[`/listings/${SLUG}`]}>
          <Routes>
            <Route path="/listings/:slug" element={<ListingDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(DETAIL.title)).toBeTruthy();
    // Owner-actions block present (Delete listing), admin block absent.
    expect(screen.getByRole("button", { name: "Delete listing" })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Take down listing" }),
    ).toBeNull();
  });

  it("confirming the shared dialog POSTs the takedown and the 404 refetch renders the no-longer-available state", async () => {
    const { fetchMock } = mountAdminTakeDown(DETAIL);
    expect(await screen.findByText(DETAIL.title)).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Take down listing" }),
    );
    // The SAME confirm dialog copy the queue uses.
    expect(screen.getByText("Take down this listing?")).toBeTruthy();
    expect(
      screen.getByText(
        `“${DETAIL.title}” will be removed from the marketplace. The seller will be notified by email and their open chats will see a moderator note. This can't be undone.`,
      ),
    ).toBeTruthy();
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Take down listing",
      }),
    );
    // The POST fired (DB id keyed — the admin endpoint's route param).
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input) === "/api/admin/listings/listing-hero-1/takedown" &&
            init?.method === "POST",
        ),
      ).toBe(true),
    );
    // The settle invalidation refetches ["listing", slug] -> 404 -> the
    // established gone state renders. That tombstone page IS the success
    // feedback on this surface.
    expect(
      await screen.findByText("This listing is no longer available"),
    ).toBeTruthy();
  });

  it("keeps the dialog open with the server failure inside on a failed takedown", async () => {
    useSession.setState({
      status: "authenticated",
      user: { ...SESSION_USER, role: "ADMIN" },
    });
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path === `/api/listings/${SLUG}` && init?.method === undefined) {
          return jsonRes(DETAIL);
        }
        if (
          init?.method === "POST" &&
          path === "/api/admin/listings/listing-hero-1/takedown"
        ) {
          return jsonRes(
            { error: { code: "CONFLICT", message: "That didn't go through." } },
            409,
          );
        }
        if (path.startsWith("/api/reports/state"))
          return jsonRes({ open: false });
        if (path === "/api/favorites/ids") return jsonRes({ slugs: [] });
        return jsonRes(ERROR_BODY, 404);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: { queries: { retry: false } },
          })
        }
      >
        <MemoryRouter initialEntries={[`/listings/${SLUG}`]}>
          <Routes>
            <Route path="/listings/:slug" element={<ListingDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(DETAIL.title)).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Take down listing" }),
    );
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Take down listing",
      }),
    );
    expect(await screen.findByText("That didn't go through.")).toBeTruthy();
    // The dialog stays open — retry stays one click away.
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

// 20-01 Task 2 (MOTION-01): the selected-thumb re-voice (opacity animates at
// the token duration; the ring steps snap — box-shadow stays outside the list)
// and the quiet links' color steps ride the token. jsdom performs no layout —
// the class list IS the contract. Additive pins; zero existing assertions touched.
describe("ListingDetailPage — MOTION-01 thumb + quiet-link recipes (20-01)", () => {
  it("the gallery thumbs carry the opacity transition list at the token duration", async () => {
    const { container } = mountDetail();
    await screen.findByText("Hero Sprint pro cycle");
    const thumbs = container.querySelectorAll("button[aria-pressed]");
    expect(thumbs.length).toBeGreaterThan(0);
    for (const thumb of thumbs) {
      expect(thumb.className).toContain("transition-[opacity]");
      expect(thumb.className).toContain("duration-(--motion-fast)");
      expect(thumb.className).toContain("ease-(--ease-standard)");
    }
  });

  it("the quiet links carry the token duration on their color steps", async () => {
    mountDetail();
    await screen.findByText("Hero Sprint pro cycle");
    const all = screen.getByRole("link", { name: "All listings" });
    expect(all.className).toContain("transition-colors");
    expect(all.className).toContain("duration-(--motion-fast)");
    expect(all.className).toContain("ease-(--ease-standard)");
    const safety = screen.getByRole("link", { name: "Safety tips" });
    expect(safety.className).toContain("transition-colors");
    expect(safety.className).toContain("duration-(--motion-fast)");
  });
});

// 20-02 Task 1 (MOTION-02): the click-to-enlarge zoom pair carries the locked
// enter/exit recipe; its bg-background/95 backdrop is NOT in the scrim
// allowlist (kept as-is). jsdom performs no layout — the class list IS the
// contract. Additive pin; zero existing assertions touched.
describe("ListingDetailPage — MOTION-02 zoom dialog choreography (20-02)", () => {
  it("the zoom pair carries the locked enter/exit recipe", async () => {
    mountDetail();
    await screen.findByText("Hero Sprint pro cycle");
    await userEvent.click(
      screen.getByRole("button", { name: "Enlarge image" }),
    );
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
      (document.querySelector('[class*="bg-background/95"]')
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

// 20-REVIEW WR-02 fix (MOTION-04 universal letter): the detail-page owner
// transition buttons are the same mutation class as the my-listings rows —
// they carry aria-busy while pending and omit it at rest. Additive case.
describe("ListingDetailPage — MOTION-04 detail transition aria-busy (review fix)", () => {
  it("the pending transition button carries aria-busy and it is absent at rest", async () => {
    let resolvePatch: () => void = () => {};
    const deferred = new Promise<Response>((resolve) => {
      resolvePatch = () => resolve(jsonRes({ ok: true }));
    });
    mountTransitions({ ...DETAIL, isOwner: true }, () => deferred);
    await screen.findByText(DETAIL.title);
    const rest = screen.getByRole("button", { name: "Mark as reserved" });
    expect(rest.hasAttribute("aria-busy")).toBe(false);
    await userEvent.click(rest);
    const busy = await screen.findByRole("button", {
      name: "Marking as reserved…",
    });
    expect(busy.getAttribute("aria-busy")).toBe("true");
    resolvePatch();
  });
});
