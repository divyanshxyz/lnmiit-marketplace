import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { EMPTY_LISTING_FIELDS, useListingDraft } from "./stores/listingDraft";
import { useSession } from "./stores/session";

// Render smoke (SC3 client side) + the 02-05 Task 3 chrome behavior: server-render
// the loading splash, and prove the header's "Log out" (AUTH-03: from any page, no
// confirmation) calls the logout endpoint and lands anonymous on the request screen.
// The imports prove @lnm/shared resolves from the client workspace.
// (03-02 D-03): `/` now renders the feed — an interactive App render needs a
// QueryClientProvider; the splash smoke test stays provider-free (nothing mounts).

const AUTHED_PAYLOAD = {
  user: {
    id: "u1",
    email: "student@lnmiit.ac.in",
    displayName: "Test Student",
    hostel: "BH1",
    batch: 2023,
  },
  profileComplete: true,
};

function jsonRes(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// Interactive App renders wrap the tree in a retry-false QueryClient — the `/`
// route mounts the feed (03-02), whose queries must not retry inside tests.
function renderApp(initialEntries: string[]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useSession.setState({ status: "loading", user: null });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("App", () => {
  it("renders the boot splash and resolves @lnm/shared imports", () => {
    const html = renderToString(<App />);
    expect(html).toContain('data-slot="skeleton"');
  });

  it("chrome Log out calls the logout endpoint and lands anonymous on /auth", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes(AUTHED_PAYLOAD);
      if (path === "/api/auth/logout") {
        return jsonRes({ message: "Logged out." });
      }
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderApp(["/"]);
    // Boot resolves -> chrome shows display name + Log out.
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
    expect(screen.getByText("Test Student")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Log out" }));
    await waitFor(() => expect(useSession.getState().status).toBe("anonymous"));
    expect(
      fetchMock.mock.calls.some(([i]) => String(i) === "/api/auth/logout"),
    ).toBe(true);
    // The single-device logout needs NO confirmation — the request screen mounts.
    expect(
      await screen.findByText("Sign in to LNMIIT Marketplace"),
    ).toBeTruthy();
  });

  // 02-07 G-2-1 regression guard: the chrome display-name affordance (E6 entry
  // point) must reach /profile — activation mounts the E5 card, not just a link.
  it("chrome display-name affordance navigates to /profile and mounts the E5 card", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes(AUTHED_PAYLOAD);
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderApp(["/"]);
    // Boot resolves -> the affordance's accessible name carries the contract
    // copy "Edit profile" suffixed with the displayed identity (WCAG 2.5.3).
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
    await user.click(
      screen.getByRole("button", { name: "Edit profile: Test Student" }),
    );
    // Activation mounts the E5 surface at /profile: the read-only card title
    // and its "Log out everywhere" action are present.
    expect(await screen.findByText("Your profile")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Log out everywhere" }),
    ).toBeTruthy();
  });

  // 03-02 D-03 route split + shell swap: an anonymous visitor gets the browse
  // feed at `/` (no auth wall) with a ghost "Sign in" where the member cluster
  // sits — and no Sell CTA (no dead auth-wall click).
  it("anonymous visitors browse the feed at / with a Sign in shell and no Sell CTA", async () => {
    const FEED_CARD = {
      slug: "hero-sprint-pro-ab12cd34",
      title: "Hero Sprint pro cycle",
      price: 150000,
      condition: "GOOD",
      negotiable: false,
      hostel: "BH1",
      coverPublicId: null,
      createdAt: new Date().toISOString(),
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes({}, 404);
      if (path.startsWith("/api/listings")) {
        return jsonRes({ items: [FEED_CARD], nextCursor: null });
      }
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderApp(["/"]);
    // Boot 404s -> anonymous -> the feed renders WITHOUT a redirect to /auth.
    expect(await screen.findByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(useSession.getState().status).toBe("anonymous");
    const signIn = screen.getByRole("button", { name: "Sign in" });
    expect(screen.queryByRole("button", { name: "Sell" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Log out" })).toBeNull();
    await user.click(signIn);
    expect(
      await screen.findByText("Sign in to LNMIIT Marketplace"),
    ).toBeTruthy();
  });

  // 03-08 D-03 final state: the posting route is RequireAuth-wrapped (UX-only;
  // the server enforces for real) — an anonymous visit lands on the auth
  // redirect and the create form NEVER flashes.
  it("anonymous /listings/new lands on the auth redirect with no form flash", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes({}, 404);
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderApp(["/listings/new"]);
    // RequireAuth: anonymous -> /auth — the request screen mounts, not the form.
    expect(
      await screen.findByText("Sign in to LNMIIT Marketplace"),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Post listing" })).toBeNull();
    expect(screen.queryByText("Post a listing")).toBeNull();
  });

  // 03-06 D-03/S3: the detail route is anonymous-capable — NO RequireAuth
  // wrapper; a visitor opens a listing login-free inside the full shell.
  it("anonymous /listings/:slug renders the detail page with no auth wall", async () => {
    const DETAIL = {
      slug: "hero-sprint-pro-ab12cd34",
      title: "Hero Sprint pro cycle",
      price: 150000,
      condition: "GOOD",
      negotiable: false,
      hostel: "BH1",
      coverPublicId: null,
      createdAt: "2026-10-30T10:00:00.000Z",
      description: "Well used cycle.",
      category: "CYCLES",
      status: "AVAILABLE",
      images: [{ publicId: "listings/cover01", sortOrder: 0 }],
      seller: {
        displayName: "Test Student",
        hostel: "BH1",
        batch: 2023,
        memberSince: "2023-08-15T00:00:00.000Z",
      },
      isOwner: false,
      updatedAt: "2026-10-30T10:00:00.000Z",
      moreFromSeller: [],
      viewerRoomId: null, // 05-01 A5 additive detail field — this fixture's viewer holds no room
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes({}, 404);
      if (path === "/api/listings/hero-sprint-pro-ab12cd34") {
        return jsonRes(DETAIL);
      }
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderApp(["/listings/hero-sprint-pro-ab12cd34"]);
    // No redirect to /auth — the detail surface mounts for the visitor.
    expect(await screen.findByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(useSession.getState().status).toBe("anonymous");
    expect(screen.queryByText("Sign in to LNMIIT Marketplace")).toBeNull();
  });

  // 03-08 S1 member cluster: the emerald Sell CTA leads the shell for a signed-in
  // member and opens the create form; the visitor shell's no-Sell rule is held by
  // the anonymous test above.
  it("member shell renders the Sell CTA which opens the create form", async () => {
    localStorage.clear();
    useListingDraft.setState({
      fields: EMPTY_LISTING_FIELDS,
      imagePublicIds: [],
      savedAt: null,
    });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes(AUTHED_PAYLOAD);
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderApp(["/"]);
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
    const sell = screen.getByRole("button", { name: "Sell" });
    await user.click(sell);
    // /listings/new mounts the create form (RequireAuth passes for a member).
    expect(
      await screen.findByRole("button", { name: "Post listing" }),
    ).toBeTruthy();
  });

  // 04-05 S1/E9: the member cluster grows the Saved + My listings nav pair
  // BEFORE the Sell CTA — icon-only aria-labels carry the visible labels
  // (WCAG 2.5.3), and both links navigate client-side to their hubs.
  it("member shell renders the Saved and My listings links before Sell, and both navigate client-side", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes(AUTHED_PAYLOAD);
      if (path === "/api/favorites/ids") return jsonRes({ slugs: [] });
      if (path === "/api/favorites") return jsonRes({ items: [] });
      if (path === "/api/listings/mine") {
        return jsonRes({ items: [], nextCursor: null });
      }
      if (path === "/api/listings") {
        return jsonRes({ items: [], nextCursor: null });
      }
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderApp(["/"]);
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
    const header = screen.getByRole("banner");
    const names = Array.from(header.querySelectorAll("button")).map(
      (button) => button.getAttribute("aria-label") ?? button.textContent ?? "",
    );
    expect(names.indexOf("Saved items")).toBeGreaterThan(-1);
    expect(names.indexOf("My listings")).toBeGreaterThan(-1);
    // S1 ordering: Saved -> My listings -> the existing cluster (Sell first).
    expect(names.indexOf("Saved items")).toBeLessThan(
      names.indexOf("My listings"),
    );
    expect(names.indexOf("My listings")).toBeLessThan(names.indexOf("Sell"));
    // Saved -> /favorites mounts the S6 hub client-side (no reload).
    await user.click(screen.getByRole("button", { name: "Saved items" }));
    expect(await screen.findByText("No favorites yet")).toBeTruthy();
    // My listings -> /my-listings mounts the S5 hub.
    await user.click(screen.getByRole("button", { name: "My listings" }));
    expect(
      await screen.findByText("You haven't posted anything yet"),
    ).toBeTruthy();
  });

  // 04-06 G-04-2 regression guard: the S1 shell collapse contract (04-UI-SPEC
  // §S1 line 99) — the display-name ghost button collapses below sm (its span is
  // the sole content, so the whole button hides — no empty 32px tap target), the
  // Verified badge below md, and the sub-sm width budget lands (cluster gap-2,
  // max-sm:px-2 squeeze on the four member buttons, brand min-w-0 truncate
  // safety valve). jsdom performs no layout — the class list IS the contract;
  // the 360px pixel truth is re-measured by /gsd:verify-work resuming UAT test 2
  // with the debug probe harness.
  it("member shell collapse contract: identity hidden below sm, Verified hidden below md, sub-sm budget classes present", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes(AUTHED_PAYLOAD);
      if (path === "/api/favorites/ids") return jsonRes({ slugs: [] });
      if (path === "/api/listings") {
        return jsonRes({ items: [], nextCursor: null });
      }
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderApp(["/"]);
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
    const header = screen.getByRole("banner");
    // S1 rule 1: identity button hidden below sm, restored inline-flex at >=sm.
    const identity = screen.getByRole("button", {
      name: "Edit profile: Test Student",
    });
    expect(identity.className).toContain("hidden");
    expect(identity.className).toContain("sm:inline-flex");
    // Long-name contract preserved: max-w-40 truncate + full value in title.
    const identitySpan = identity.querySelector("span");
    expect(identitySpan).toBeTruthy();
    expect(identitySpan?.className).toContain("max-w-40");
    expect(identitySpan?.className).toContain("truncate");
    expect(identitySpan?.getAttribute("title")).toBe("Test Student");
    // S1 rule 2: the Verified badge is hidden below md (unchanged at >=md).
    const badge = screen.getByText("Verified");
    expect(badge.className).toContain("hidden");
    expect(badge.className).toContain("md:inline-flex");
    // Sub-sm budget: the cluster gap tightens below sm (sm:gap-3 restores).
    const cluster = header.lastElementChild as HTMLElement;
    expect(cluster.className).toContain("gap-2");
    expect(cluster.className).toContain("sm:gap-3");
    // ...and the four member buttons carry the padding-only squeeze below sm
    // (h-8 targets and shrink-0 ride button.tsx's own contract — not asserted here).
    for (const name of ["Saved items", "My listings", "Sell", "Log out"]) {
      expect(screen.getByRole("button", { name }).className).toContain(
        "max-sm:px-2",
      );
    }
    // Brand safety valve: under squeeze the brand ellipsizes instead of
    // wrapping to two lines or overflowing (the 320px survival mechanism).
    const brand = header.firstElementChild as HTMLElement;
    expect(brand.className).toContain("min-w-0");
    expect(brand.className).toContain("truncate");
  });

  // 04-05 E9: anonymous sessions render the visitor cluster WITHOUT either new
  // link (both hubs are auth-gated — no dead click).
  it("anonymous shell renders neither the Saved nor the My listings link", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes({}, 404);
      if (path === "/api/listings") {
        return jsonRes({ items: [], nextCursor: null });
      }
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderApp(["/"]);
    expect(await screen.findByText("No listings yet")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Saved items" })).toBeNull();
    expect(screen.queryByRole("button", { name: "My listings" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sell" })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
  });

  // 04-05 S6.1/E9: /favorites sits behind the UX-only RequireAuth guard — an
  // anonymous visit lands on the auth redirect and the hub NEVER flashes.
  it("anonymous /favorites lands on the auth redirect with no saved-page flash", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes({}, 404);
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderApp(["/favorites"]);
    expect(
      await screen.findByText("Sign in to LNMIIT Marketplace"),
    ).toBeTruthy();
    expect(screen.queryByText("No favorites yet")).toBeNull();
    expect(screen.queryByText("Saved items")).toBeNull();
  });
});
