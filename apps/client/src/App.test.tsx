import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { EMPTY_LISTING_FIELDS, useListingDraft } from "./stores/listingDraft";
import { useSession } from "./stores/session";

// Socket seam stub (05-06): the bridge lives at the App root, so every App
// render would otherwise dial a real socket.io handshake from jsdom (XHR to
// localhost) and its connect_error recovery would consult the stubbed fetch —
// flipping test sessions anonymous mid-assertion. These App tests assert chrome
// and routing, not the socket, so the module is mocked inert at the seam (the
// room suite drives the REAL bridge through a socket.io-client transport mock
// instead — ChatRoomPage.test.tsx).
vi.mock("./lib/socket", () => ({
  socket: {
    connect: vi.fn(),
    disconnect: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn(),
  },
  initSocketBridge: vi.fn(() => () => {}),
  useSocketConnected: vi.fn(() => true),
}));

// Render smoke (SC3 client side) + the 02-05 Task 3 chrome behavior: server-render
// the loading splash, and prove the header's "Log out" (AUTH-03: from any page, no
// confirmation) calls the logout endpoint and lands anonymous on the request screen.
// The imports prove @lnm/shared resolves from the client workspace.
// (03-02 D-03, 21-01 LAND-07 re-pin): `/browse` renders the feed — an
// interactive App render needs a QueryClientProvider; the splash smoke test
// stays provider-free (nothing mounts).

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

// 06-05 D-02: the ADMIN session fixture — the 06-03 session-role widening's
// explicit form (a typed SessionUser literal must carry role).
const ADMIN_PAYLOAD = {
  ...AUTHED_PAYLOAD,
  user: { ...AUTHED_PAYLOAD.user, role: "ADMIN" },
};

function jsonRes(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// Interactive App renders wrap the tree in a retry-false QueryClient — the
// `/browse` route mounts the feed (03-02, 21-01 re-pin), whose queries must
// not retry inside tests.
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
  // 21-01: jsdom persists document.title across cases — reset so the title
  // pins observe the mechanism, not the previous case.
  document.title = "";
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("App", () => {
  it("renders the boot splash and resolves @lnm/shared imports", () => {
    // The socket bridge (05-06) reads the QueryClient at the root, so the
    // splash render now carries a provider — the assertion is unchanged
    // (the splash covers everything; nothing else mounts).
    const html = renderToString(
      <QueryClientProvider client={new QueryClient()}>
        <App />
      </QueryClientProvider>,
    );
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
    renderApp(["/browse"]);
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
    renderApp(["/browse"]);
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

  // 03-02 D-03 route split + shell swap, 21-01 LAND-07 re-pin: an anonymous
  // visitor gets the browse feed at /browse (no auth wall) with a ghost "Sign
  // in" where the member cluster sits — and no Sell CTA (no dead auth-wall
  // click). The root path is the landing's.
  it("anonymous visitors browse the feed at /browse with a Sign in shell and no Sell CTA", async () => {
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
    renderApp(["/browse"]);
    // Boot 404s -> anonymous -> the feed renders WITHOUT a redirect to /auth.
    expect(await screen.findByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(useSession.getState().status).toBe("anonymous");
    const signIn = screen.getByRole("button", { name: "Sign in" });
    expect(screen.queryByRole("button", { name: "Sell an item" })).toBeNull();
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
      id: "listing-hero-1", // 05-04: the detail wire carries the DB id (the Chat CTA's create-or-return POST)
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
        // Phase 6 (SAFE-01, 06-01): the detail wire now carries the seller DB id (the Report-seller target)
        id: "seller-fixture-1",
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

  // 03-08 S1 member cluster: the accent-filled "Sell an item" CTA leads the
  // shell for a signed-in member and opens the create form; the visitor shell's
  // no-Sell rule is held by the anonymous test above. The label is re-pinned
  // from "Sell" per 10-UI-SPEC §Copywriting Contract (verb+noun voice, the
  // hidden-below-sm span + aria-label).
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
    renderApp(["/browse"]);
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
    const sell = screen.getByRole("button", { name: "Sell an item" });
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
    renderApp(["/browse"]);
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
    // 10-04 note: the feed's PageHeader masthead (10-UI-SPEC §6) also computes
    // the banner role under jsdom's role table — the SHELL BAR is the document's
    // FIRST banner (App renders it before the routed page), so the shell
    // queries scope to [0]; every assertion below is unchanged.
    const header = screen.getAllByRole("banner")[0];
    const names = Array.from(header.querySelectorAll("button")).map(
      (button) => button.getAttribute("aria-label") ?? button.textContent ?? "",
    );
    expect(names.indexOf("Saved items")).toBeGreaterThan(-1);
    expect(names.indexOf("My listings")).toBeGreaterThan(-1);
    // S1 ordering: Saved -> My listings -> the existing cluster (Sell first).
    expect(names.indexOf("Saved items")).toBeLessThan(
      names.indexOf("My listings"),
    );
    expect(names.indexOf("My listings")).toBeLessThan(
      names.indexOf("Sell an item"),
    );
    // Saved -> /favorites mounts the S6 hub client-side (no reload).
    await user.click(screen.getByRole("button", { name: "Saved items" }));
    expect(await screen.findByText("No favorites yet")).toBeTruthy();
    // My listings -> /my-listings mounts the S5 hub.
    await user.click(screen.getByRole("button", { name: "My listings" }));
    expect(
      await screen.findByText("You haven't posted anything yet"),
    ).toBeTruthy();
  });

  // 04-06 G-04-2 regression guard, extended 05-04 (D-11): the S1 shell collapse
  // contract (04-UI-SPEC §S1 line 99) — the display-name ghost button collapses
  // below sm (its span is the sole content, so the whole button hides — no empty
  // 32px tap target), the Verified badge below md, and the sub-sm width budget
  // lands (cluster gap-2, max-sm:px-2 squeeze on the FIVE member buttons, brand
  // min-w-0 truncate absorber). The fifth button (Chats) adds ~40px below sm on
  // top of 04-06's measured 353.3px — the brand's min-w-0 truncate is the
  // DESIGNATED absorber (it may compress to "LNMIIT…"), and this extension is
  // the 360px re-proof per D-11: tested up front, not discovered later.
  // Phase 9 unit 3 supersedes the button count (THEME-01, UI-SPEC unit 3 row):
  // the icon-only theme toggle joins the cluster far right as its sixth member
  // (its aria-label appends LAST to the DOM-derived names array — the indexOf
  // order assertions are unaffected). It is size-9 FIXED width with no padding
  // lever, so it does NOT join the max-sm:px-2 squeeze loop below — the brand
  // min-w-0 truncate absorber now covers SIX buttons.
  // Phase 10 supersedes the Sell name + the sub-sm budget arithmetic
  // (10-UI-SPEC §Surface Contracts §1 + §Copywriting Contract): the CTA
  // re-pins to "Sell an item" and joins the icon-only-below-sm pattern (its
  // label span hides below sm, the aria-label carries the name), so the sub-sm
  // cluster SHRINKS ~22px versus "Sell"-as-text — the width budget improves
  // under the same absorber; the member nav rows raise to the h-9 36px levers
  // (size="lg" + the toggle's size="icon-lg" = size-9) — heights only, widths
  // unchanged. The brand absorber still covers six buttons.
  // jsdom performs no layout — the class list IS the contract; the 360px pixel
  // truth is re-measured by /gsd:verify-work resuming UAT test 2 with the
  // debug probe harness.
  it("member shell collapse contract: identity hidden below sm, Verified hidden below md, sub-sm budget classes present", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes(AUTHED_PAYLOAD);
      if (path === "/api/favorites/ids") return jsonRes({ slugs: [] });
      if (path === "/api/chats") return jsonRes({ rooms: [] });
      if (path === "/api/listings") {
        return jsonRes({ items: [], nextCursor: null });
      }
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderApp(["/browse"]);
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
    // 10-04 note: the feed's PageHeader masthead (10-UI-SPEC §6) also computes
    // the banner role under jsdom's role table — the SHELL BAR is the document's
    // FIRST banner (App renders it before the routed page), so the shell
    // queries scope to [0]; every assertion below is unchanged.
    const header = screen.getAllByRole("banner")[0];
    // S1 member nav order (05-04, D-11): Chats leads the group — Chats ->
    // Saved -> My listings -> the existing cluster (Sell first). The locked
    // 04-05 invariants hold (all nav links precede Sell; Saved before My
    // listings).
    const names = Array.from(header.querySelectorAll("button")).map(
      (button) => button.getAttribute("aria-label") ?? button.textContent ?? "",
    );
    expect(names.indexOf("Chats")).toBeGreaterThan(-1);
    expect(names.indexOf("Chats")).toBeLessThan(names.indexOf("Saved items"));
    expect(names.indexOf("Saved items")).toBeLessThan(
      names.indexOf("My listings"),
    );
    expect(names.indexOf("My listings")).toBeLessThan(
      names.indexOf("Sell an item"),
    );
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
    // ...and the FIVE member buttons carry the padding-only squeeze below sm
    // (h-8 targets and shrink-0 ride button.tsx's own contract — not asserted
    // here; max-sm:px-2 is already applied to the new Chats button per D-11).
    for (const name of [
      "Chats",
      "Saved items",
      "My listings",
      "Sell an item",
      "Log out",
    ]) {
      expect(screen.getByRole("button", { name }).className).toContain(
        "max-sm:px-2",
      );
    }
    // Phase 10 geometry re-pin (10-UI-SPEC §1, UI-04 — additive pins; the
    // collapse/nav assertions above are preserved verbatim): the bar is the
    // scroll-anchored app bar (sticky top-0 z-40) and the nav rows ride the
    // h-9 36px levers — the member ghost buttons, the identity button, the
    // Sell CTA and Log out at size="lg" (h-9 rides the rendered className
    // from button.tsx's lg variant).
    expect(header.className).toContain("sticky");
    expect(header.className).toContain("top-0");
    expect(header.className).toContain("z-40");
    for (const name of [
      "Chats",
      "Saved items",
      "My listings",
      "Sell an item",
      "Edit profile: Test Student",
      "Log out",
    ]) {
      expect(screen.getByRole("button", { name }).className).toContain("h-9");
    }
    // Brand absorber (the D-11 width-budget designated lever): under the
    // five-button squeeze the brand ellipsizes instead of wrapping to two
    // lines or overflowing — min-w-0 truncate on the brand element. Phase 9:
    // the absorber's budget now covers the sixth (theme toggle) member too.
    const brand = header.firstElementChild as HTMLElement;
    expect(brand.className).toContain("min-w-0");
    expect(brand.className).toContain("truncate");
    // Theme toggle presence (THEME-01, Phase 9 unit 3): exactly the two
    // spec-pinned aria-labels, binary — the toggle renders in both shell
    // branches (the anonymous-shell test below now ASSERTS that branch — the
    // IN-05 correction from the 09 checker ledger, ridden by the Phase 10
    // shell commit: the comment previously claimed coverage the test lacked).
    const toggle = screen.getByRole("button", {
      name: /Switch to (dark|light) theme/,
    });
    expect(toggle).toBeTruthy();
    // ...and rides the size-9 icon-lg lever (10-UI-SPEC §1 nav-row geometry).
    expect(toggle.className).toContain("size-9");
    // Chats anatomy (D-11, the Saved/My-listings pattern verbatim): MessageCircle
    // icon, hidden-below-sm label span, and client-side navigation to /chats.
    const chats = screen.getByRole("button", { name: "Chats" });
    expect(chats.querySelector("svg.lucide-message-circle")).not.toBeNull();
    const chatsLabel = chats.querySelector("span");
    expect(chatsLabel?.className).toContain("hidden");
    expect(chatsLabel?.className).toContain("sm:inline");
    await user.click(chats);
    expect(await screen.findByRole("heading", { name: "Chats" })).toBeTruthy();
  });

  // 06-05 S1 amendment (D-02), 06-09 gap G-06-3 closure: the Admin nav item
  // joins the member cluster at lg+ — the locked order Chats -> Saved ->
  // My listings -> Admin -> Sell, the Gavel icon, and the identity-button
  // class contract (the WHOLE button hides below lg — no sub-lg entry). The
  // shipped threshold joined the labeled cluster at md, and 768px proved
  // tight: measured live at exactly 768px in an admin session, scrollWidth
  // 786 > 768 with Log out clipped to its first glyph and a horizontal
  // scrollbar present (UAT 2026-11-06, gap G-06-3) — the UI-SPEC-sanctioned
  // fallback lever was pulled, raising the item's threshold to lg. Below lg
  // (<1024px) admins reach /admin by direct URL — the 06-05 declared rule,
  // its band widened from <768 to <1024 by this fix. At 768px the cluster
  // without Admin is ~688px and fits; at 1024px the full eight-item cluster
  // is ~785px < 1024. The Verified badge keeps its md visibility per S1
  // rule 2. jsdom performs no layout — the class list IS the contract; the
  // live re-measure of the lg band belongs to /gsd:verify-work.
  it("admin shell renders the Admin nav item in the locked order with the lg-band class contract", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes(ADMIN_PAYLOAD);
      if (path === "/api/favorites/ids") return jsonRes({ slugs: [] });
      if (path === "/api/listings")
        return jsonRes({ items: [], nextCursor: null });
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderApp(["/browse"]);
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
    // 10-04 note: the feed's PageHeader masthead (10-UI-SPEC §6) also computes
    // the banner role under jsdom's role table — the SHELL BAR is the document's
    // FIRST banner (App renders it before the routed page), so the shell
    // queries scope to [0]; every assertion below is unchanged.
    const header = screen.getAllByRole("banner")[0];
    // Locked order: Chats -> Saved -> My listings -> Admin -> then Sell.
    const names = Array.from(header.querySelectorAll("button")).map(
      (button) => button.getAttribute("aria-label") ?? button.textContent ?? "",
    );
    expect(names.indexOf("Admin")).toBeGreaterThan(-1);
    expect(names.indexOf("Admin")).toBeGreaterThan(
      names.indexOf("My listings"),
    );
    expect(names.indexOf("Admin")).toBeLessThan(names.indexOf("Sell an item"));
    // Whole-button class contract (the identity-button precedent): hidden
    // below lg, restored inline-flex at >=lg — no icon-only sub-lg collapse.
    const admin = screen.getByRole("button", { name: "Admin" });
    expect(admin.className).toContain("hidden");
    expect(admin.className).toContain("lg:inline-flex");
    // Phase 10 geometry re-pin (10-UI-SPEC §1, UI-04): the Admin ghost rides
    // the h-9 36px lever (size="lg") with the rest of the nav rows.
    expect(admin.className).toContain("h-9");
    // Gavel icon + visible fixed label.
    expect(admin.querySelector("svg.lucide-gavel")).not.toBeNull();
    expect(admin.textContent).toContain("Admin");
    // The lg-cluster DOM contract: the brand keeps its min-w-0 truncate (the
    // designated absorber) and the Verified badge keeps hidden-below-md.
    const brand = header.firstElementChild as HTMLElement;
    expect(brand.className).toContain("min-w-0");
    expect(brand.className).toContain("truncate");
    const badge = screen.getByText("Verified");
    expect(badge.className).toContain("hidden");
    expect(badge.className).toContain("md:inline-flex");
  });

  // 06-05 D-02: STUDENT and anonymous sessions render NO Admin item — no dead
  // click, no admin chrome leak (a missing/absent role degrades to STUDENT).
  it("non-admin shells render no Admin nav item (STUDENT and anonymous)", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes(AUTHED_PAYLOAD);
      if (path === "/api/listings")
        return jsonRes({ items: [], nextCursor: null });
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderApp(["/browse"]);
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
    expect(screen.queryByRole("button", { name: "Admin" })).toBeNull();
    cleanup();
    // Anonymous: the visitor cluster — no Admin item either.
    const anonMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes({}, 404);
      if (path === "/api/listings")
        return jsonRes({ items: [], nextCursor: null });
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", anonMock);
    renderApp(["/browse"]);
    expect(await screen.findByText("No listings yet")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Admin" })).toBeNull();
  });

  // 06-05 D-02: /admin sits behind RequireAuth + the UX-only role gate — a
  // non-admin session is redirected to the feed at /browse (21-01 LAND-07
  // re-target) WITHOUT the dashboard shell flashing (no 403 flash, no
  // half-authed chrome). The server's requireAdmin stays authoritative for
  // the APIs regardless.
  it("/admin redirects a non-admin session to /browse with no dashboard flash", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes(AUTHED_PAYLOAD);
      if (path === "/api/listings")
        return jsonRes({ items: [], nextCursor: null });
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderApp(["/admin"]);
    // The redirect lands on the feed — the queue surface NEVER mounts.
    expect(await screen.findByText("No listings yet")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Moderation" })).toBeNull();
    // And the queue API was never fetched (the redirect beat the page mount).
    expect(
      fetchMock.mock.calls.some(
        ([input]) => String(input) === "/api/admin/reports",
      ),
    ).toBe(false);
  });

  // 06-05 D-02 (the admin half of the route contract): an ADMIN session mounts
  // the moderation queue inside the shell — the role gate passes the ADMIN
  // session through to the page.
  it("/admin mounts the moderation queue for an ADMIN session", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes(ADMIN_PAYLOAD);
      if (path === "/api/admin/reports") return jsonRes([]);
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderApp(["/admin"]);
    expect(
      await screen.findByRole("heading", { name: "Moderation" }),
    ).toBeTruthy();
    expect(await screen.findByText("No open reports")).toBeTruthy();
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
    renderApp(["/browse"]);
    expect(await screen.findByText("No listings yet")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Saved items" })).toBeNull();
    expect(screen.queryByRole("button", { name: "My listings" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sell an item" })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    // IN-05 (the 09 checker ledger): the anonymous-branch toggle coverage the
    // member collapse-contract test's comment claims is asserted HERE — the
    // toggle renders in both shell branches with the same two aria-labels
    // (previously this test only rendered the branch without asserting it).
    expect(
      screen.getByRole("button", { name: /Switch to (dark|light) theme/ }),
    ).toBeTruthy();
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

  // 05-04 D-12/S1: /chats sits behind the UX-only RequireAuth guard (the server
  // re-checks identity AND room membership on /api/chats) — anonymous visits
  // land on the auth redirect (no hub flash; no dead anonymous click since the
  // shell renders no Chats button for visitors), and a member mounts the hub.
  it("anonymous /chats lands on the auth redirect with no hub flash", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes({}, 404);
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderApp(["/chats"]);
    expect(
      await screen.findByText("Sign in to LNMIIT Marketplace"),
    ).toBeTruthy();
    expect(screen.queryByText("No chats yet")).toBeNull();
  });

  it("authenticated /chats mounts the hub inside the shell", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes(AUTHED_PAYLOAD);
      if (path === "/api/chats") return jsonRes({ rooms: [] });
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderApp(["/chats"]);
    // No redirect — the hub surface mounts for the member.
    expect(await screen.findByRole("heading", { name: "Chats" })).toBeTruthy();
  });

  // 05-04 D-12/S9: /chats/:roomId is the D-15 email deep-link target — an
  // anonymous visitor redirects to /auth CARRYING the room path in state.from
  // (the S9 return path asserted behaviorally in auth.screens.test.tsx).
  it("anonymous /chats/:roomId lands on the auth redirect (the deep-link guard)", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes({}, 404);
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderApp(["/chats/room-1"]);
    expect(
      await screen.findByText("Sign in to LNMIIT Marketplace"),
    ).toBeTruthy();
  });

  it("authenticated /chats/:roomId mounts the guarded room route", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes(AUTHED_PAYLOAD);
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderApp(["/chats/room-1"]);
    // No redirect to /auth — the room route passes the guard for a member
    // (the placeholder body renders nothing yet; 05-06 fills it).
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
    expect(screen.queryByText("Sign in to LNMIIT Marketplace")).toBeNull();
  });

  // 06-04 SAFE-04/D-15: /safety is the PUBLIC static safety page — anonymous-
  // accessible (NO RequireAuth, the detail route's anonymous-capable shape)
  // and rendered inside the shell. Zero fetch: the page fires no data
  // requests (only the boot /me). (The Admin-nav extension is 06-05's scope.)
  it("anonymous /safety renders the static page inside the shell with no auth wall and zero data fetches", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes({}, 404);
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderApp(["/safety"]);
    // No redirect — the page mounts for the visitor: the h1 and the four
    // fixed tip labels with the closing report-prompt line.
    expect(await screen.findByRole("heading", { name: "Safety" })).toBeTruthy();
    expect(screen.getByText("Meet in a public spot")).toBeTruthy();
    expect(screen.getByText("Inspect before you pay")).toBeTruthy();
    expect(screen.getByText("Never share OTPs or UPI details")).toBeTruthy();
    expect(screen.getByText("Keep deals in person")).toBeTruthy();
    expect(
      screen.getByText(
        "See something suspicious? Use Report on any listing or chat — moderators review every report.",
      ),
    ).toBeTruthy();
    // The shell chrome is present (the page renders inside AppShell).
    expect(screen.getByText("LNMIIT Marketplace")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    // Zero fetch: the page itself fires no data requests.
    const dataCalls = fetchMock.mock.calls.filter(
      ([input]) => String(input) !== "/api/auth/me",
    );
    expect(dataCalls).toHaveLength(0);
  });

  // 21-01 LAND-07 re-pin: the brand tap lands on the member feed at /browse.
  it("clicking the brand logo navigates to the feed /browse and mounts the feed", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes({}, 404);
      if (path.startsWith("/api/listings")) {
        return jsonRes({ items: [], nextCursor: null });
      }
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderApp(["/safety"]);

    // Starts on /safety
    expect(await screen.findByRole("heading", { name: "Safety" })).toBeTruthy();

    // Click the logo brand link
    const logoLink = screen.getByRole("link", {
      name: "LNMIIT Marketplace home",
    });
    expect(logoLink).toBeTruthy();
    await user.click(logoLink);

    // Navigates to the feed `/browse`, where FeedPage mounts the Marketplace
    // masthead
    expect(
      await screen.findByRole("heading", { name: "Marketplace" }),
    ).toBeTruthy();
  });
});

// 19-02 STATES-03: the OfflineBanner wiring pins. The strip lives in AppShell
// strictly between </header> and {children}, so every shell route shows it
// while offline and it is GONE on the standalone auth screens (no shell —
// designed; auth requires the network anyway). /safety is the harness route
// (renders inside the shell, fires zero data fetches). The offline seam is
// onlineManager.setOnline — the same one-source seam the hook and banner
// suites pin; hygiene resets with setOnline(true) so offline state never
// leaks between tests.
describe("App offline banner (19-02 STATES-03)", () => {
  const BANNER_COPY = "You’re offline. Some things may be out of date.";

  function stubBootFetch() {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes({}, 404);
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  beforeEach(() => {
    onlineManager.setOnline(true);
  });

  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it("renders no offline banner while online", async () => {
    stubBootFetch();
    renderApp(["/safety"]);
    expect(await screen.findByRole("heading", { name: "Safety" })).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows the offline banner under the shell header while offline and clears it on reconnect", async () => {
    stubBootFetch();
    renderApp(["/safety"]);
    expect(await screen.findByRole("heading", { name: "Safety" })).toBeTruthy();
    act(() => {
      onlineManager.setOnline(false);
    });
    const strip = screen.getByRole("status");
    // Strictly between </header> and {children}: the strip's previous
    // sibling IS the shell header element.
    expect(strip.previousElementSibling?.tagName).toBe("HEADER");
    expect(strip.parentElement?.className).toContain("flex-col");
    expect(strip.parentElement?.className).toContain(
      "has-[[data-slot=chat-room]]:h-dvh",
    );
    expect(strip.textContent).toBe(BANNER_COPY);
    act(() => {
      onlineManager.setOnline(true);
    });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("never renders the banner on the /auth screen even while offline (no shell — designed)", async () => {
    stubBootFetch();
    renderApp(["/auth"]);
    expect(
      await screen.findByText("Sign in to LNMIIT Marketplace"),
    ).toBeTruthy();
    act(() => {
      onlineManager.setOnline(false);
    });
    expect(screen.queryByRole("status")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 19-04 STATES-04: the designed 404 at the catch-all. The `*` route renders
// NotFoundPage inside the shell — the ONE EmptyState geometry with the
// compass illustration above the heading, the fixed noticeboard-voice copy,
// and exactly one default-variant CTA navigating to "/browse" (21-01
// LAND-07 re-target — the recovery destination is the member feed, never
// the marketing page). No unknown-route/
// catch-all pin pre-existed anywhere in this suite — these pins are MINTED
// same-commit as the route swap (re-pin never neuter: zero deletions). The
// hostile deep link pins the T-19-04 mitigation: the URL is never rendered —
// fixed strings only. The dead deep-link distinction holds: /listings/<bad-
// slug> matches its own route and renders the detail page's designed gone
// state, never the 404.
// ---------------------------------------------------------------------------
describe("App unknown routes (19-04 STATES-04)", () => {
  const NOT_FOUND_HEADING = "Nothing pinned here";
  const NOT_FOUND_BODY =
    "There's nothing at this address — the link may be old or mistyped.";

  function stubBootOnlyFetch() {
    return vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes({}, 404);
      if (path.startsWith("/api/listings")) {
        return jsonRes({ items: [], nextCursor: null });
      }
      return jsonRes({}, 404);
    });
  }

  it("renders the designed 404 inside the shell — illustration, fixed copy, exactly one CTA to /browse", async () => {
    vi.stubGlobal("fetch", stubBootOnlyFetch());
    const user = userEvent.setup();
    const { container } = renderApp(["/nope/deep/link"]);
    // The ONE EmptyState geometry with the compass illustration above the
    // heading and the fixed body copy.
    expect(
      await screen.findByRole("heading", { name: NOT_FOUND_HEADING }),
    ).toBeTruthy();
    expect(screen.getByText(NOT_FOUND_BODY)).toBeTruthy();
    const emptyState = container.querySelector('[data-slot="empty-state"]');
    expect(emptyState).not.toBeNull();
    expect(emptyState!.querySelector("svg")).not.toBeNull();
    // Exactly ONE recovery CTA — the default variant (the primary fill, no
    // outline marker).
    const ctas = screen.getAllByRole("button", { name: "Back to the feed" });
    expect(ctas).toHaveLength(1);
    expect(ctas[0]!.className).toContain("bg-primary");
    expect(ctas[0]!.className).not.toContain("border-border");
    // The shell nav stays reachable above the 404 — the student is never
    // trapped.
    expect(screen.getAllByRole("banner").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    // 21-01 Task-2 re-pin: the CTA's destination is the member feed at
    // /browse — the feed mounts and the 404 unmounts (the sweep completes
    // the leg this commit pins). Evidence-parseability restructure (the
    // 17-02 lesson): bare expectation OUTSIDE waitFor.
    await user.click(ctas[0]!);
    let feedMounted = false;
    for (let i = 0; i < 20 && !feedMounted; i += 1) {
      feedMounted =
        screen.queryByRole("heading", { name: "Marketplace" }) !== null;
      if (!feedMounted) await act(async () => {});
    }
    expect(feedMounted).toBe(true);
    expect(
      screen.queryByRole("heading", { name: NOT_FOUND_HEADING }),
    ).toBeNull();
  });

  it("renders the fixed copy for a hostile deep link — the URL is never reflected (T-19-04)", async () => {
    vi.stubGlobal("fetch", stubBootOnlyFetch());
    renderApp(["/nope/deep/link"]);
    expect(
      await screen.findByRole("heading", { name: NOT_FOUND_HEADING }),
    ).toBeTruthy();
    expect(screen.getByText(NOT_FOUND_BODY)).toBeTruthy();
    // The unmatched URL never appears anywhere in the rendered DOM — the
    // copy is fixed; location.pathname is never interpolated into any state
    // component.
    expect(document.body.textContent).not.toContain("/nope/deep/link");
    expect(document.body.textContent).not.toContain("nope");
  });

  it("keeps the dead deep-link distinction: /listings/<bad-slug> renders the detail gone state, not the 404", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes({}, 404);
      if (path === "/api/listings/bad-slug-xyz") {
        return jsonRes({ message: "Not found" }, 404);
      }
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    const { container } = renderApp(["/listings/bad-slug-xyz"]);
    // The detail page's designed gone state mounts — the catch-all NEVER
    // absorbs a URL that matched a route.
    expect(
      await screen.findByText("This listing is no longer available"),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back to feed" })).toBeTruthy();
    expect(
      screen.queryByRole("heading", { name: NOT_FOUND_HEADING }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Back to the feed" }),
    ).toBeNull();
    // The gone state carries no illustration (the compass rides the 404
    // only — neither state absorbs the other).
    expect(container.querySelector('[data-slot="empty-state"] svg')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 21-01 LAND-07: the root path serves the lazy landing OUTSIDE the shell
// (the boot splash owns the loading window — no branch flicker) and /browse
// serves the feed inside AppShell. Document titles are order-safe: the
// neutral shell default runs pre-paint (useLayoutEffect keyed on the
// pathname) so it can never clobber a page's passive title effect on cold
// boot, and every title-less shell page resets to neutral on navigation
// (21-RESEARCH Pattern 3). These pins boot through App — the route table +
// the first lazy route are the surface under test; the landing suite pins
// the session branches in isolation.
// ---------------------------------------------------------------------------
describe("App landing route + order-safe titles (21-01 LAND-07)", () => {
  const LANDING_HEADLINE = "The campus marketplace, verified.";
  const LANDING_TITLE = "LNMIIT Marketplace — the campus marketplace, verified";
  const FEED_TITLE = "Browse listings — LNMIIT Marketplace";

  function stubAnonymousBoot() {
    return vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes({}, 404);
      if (path.startsWith("/api/listings")) {
        return jsonRes({ items: [], nextCursor: null });
      }
      return jsonRes({}, 404);
    });
  }

  // The lazy-chunk mount settle: RTL waitFor's interval polling is what
  // reliably observes the landing's dynamic-import resolution (bare act
  // flushes — even macrotask-pumped — can miss the first mount after certain
  // prior renders; the 404-CTA pin's findBy* already proved waitFor awaits
  // the first lazy mount). The FINAL assertions stay OUTSIDE waitFor so the
  // pins fail as bare AssertionError dumps-free diagnostics.
  async function waitForLandingMounted() {
    await waitFor(() => expect(document.querySelector("main")).not.toBeNull());
  }

  it("the root path mounts the landing headline as the h1", async () => {
    vi.stubGlobal("fetch", stubAnonymousBoot());
    renderApp(["/"]);
    // The boot splash owns loading; wait on the STORE scalar first.
    await waitFor(() => expect(useSession.getState().status).toBe("anonymous"));
    await waitForLandingMounted();
    expect(document.querySelector("main h1")?.textContent ?? "").toBe(
      LANDING_HEADLINE,
    );
  });

  it("the root path sets the landing document title", async () => {
    vi.stubGlobal("fetch", stubAnonymousBoot());
    renderApp(["/"]);
    await waitFor(() => expect(useSession.getState().status).toBe("anonymous"));
    await waitForLandingMounted();
    expect(document.title).toBe(LANDING_TITLE);
  });

  it("the /browse cold boot sets the feed title without the neutral clobber", async () => {
    vi.stubGlobal("fetch", stubAnonymousBoot());
    renderApp(["/browse"]);
    await waitFor(() => expect(useSession.getState().status).toBe("anonymous"));
    for (let i = 0; i < 5 && document.title === ""; i += 1) {
      await act(async () => {});
    }
    expect(document.title).toBe(FEED_TITLE);
  });

  it("navigating to a title-less shell page resets the title to the neutral default", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonRes(AUTHED_PAYLOAD);
      if (path === "/api/favorites/ids") return jsonRes({ slugs: [] });
      if (path === "/api/chats") return jsonRes({ rooms: [] });
      if (path.startsWith("/api/listings")) {
        return jsonRes({ items: [], nextCursor: null });
      }
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderApp(["/browse"]);
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
    for (let i = 0; i < 5 && document.title === ""; i += 1) {
      await act(async () => {});
    }
    expect(document.title).toBe(FEED_TITLE);
    // /chats is a title-less shell page — the pathname-keyed reset owns it.
    await user.click(screen.getByRole("button", { name: "Chats" }));
    for (let i = 0; i < 5 && document.title === FEED_TITLE; i += 1) {
      await act(async () => {});
    }
    expect(document.title).toBe("LNMIIT Marketplace");
  });

  // Nyquist gap closure: LAND-07's "landing outside the auth shell with its
  // own layout" clause. The route pins above assert what mounts at `/`; this
  // pin asserts what must NOT — the shell's chrome, for a signed-in member
  // (the state where AppShell would render its header, nav, and Sell CTA).
  it("the root path renders the landing OUTSIDE the auth shell: one header, no shell member chrome", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const path = String(input);
        if (path === "/api/auth/me") return jsonRes(AUTHED_PAYLOAD);
        if (path === "/api/favorites/ids") return jsonRes({ slugs: [] });
        if (path === "/api/chats") return jsonRes({ rooms: [] });
        if (path.startsWith("/api/listings")) {
          return jsonRes({ items: [], nextCursor: null });
        }
        return jsonRes({}, 404);
      }),
    );
    renderApp(["/"]);
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
    await waitForLandingMounted();
    // Exactly ONE header in the document: the landing's own sticky nav. A
    // shell mount would render AppShell's <header> alongside it.
    expect(document.querySelectorAll("header")).toHaveLength(1);
    // The shell's member chrome is absent at the public root (the
    // authenticated session is the state where AppShell renders ALL of it).
    expect(screen.queryByText("Sell an item")).toBeNull();
    expect(screen.queryByText("Chats")).toBeNull();
    expect(screen.queryByText("Saved")).toBeNull();
    expect(screen.queryByText("My listings")).toBeNull();
    // The landing's OWN layout is present: its wordmark nav, the signed-in
    // CTA rows (nav + hero + closing echo the label), and the headline.
    expect(
      screen.getAllByRole("link", { name: "LNMIIT Marketplace home" }).length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      screen.getAllByRole("link", { name: "Open the marketplace" }).length,
    ).toBeGreaterThanOrEqual(1);
    expect(document.querySelector("main h1")?.textContent ?? "").toBe(
      LANDING_HEADLINE,
    );
  });
});
