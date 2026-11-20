import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

// The two-lane GoogleSignInButton suite (Pitfall 7 — NEVER inject the real GIS
// script in jsdom):
//   1. Fallback lane — the brand-token anchor is the door when the GIS lane is
//      inert (missing env) or the script never becomes an API; its click still
//      navigates full-page to the start URL.
//   2. GIS lane — with window.google.accounts.id stubbed (simulating an
//      already-loaded script) and the env present, renderButton receives the
//      dedicated unmanaged target div (data-slot="google-signin-target") and
//      the EXACT UI-SPEC config; initialize stays single-call across remounts;
//      theme flips re-issue renderButton into the SAME unmanaged target while
//      the fallback stays mounted behind the hidden toggle (G-17-1). The
//      container-clearing crash class (the REAL GIS mutation) is pinned too.
//
// Harness idiom (07 both-env-shape): the component's GIS loader singleton is
// MODULE-SCOPED state, so vi.resetModules() in beforeEach + dynamic re-import
// inside each test gives every test a fresh singleton AND a fresh useTheme
// store — component and test handle must come from the SAME re-evaluated
// registry or the store subscription would hit a different instance. The env
// var is read inside the component body, so vi.stubEnv before render is
// sufficient (no static-import capture).
//
// window.location.assign is [LegacyUnforgeable] in jsdom 30 (non-writable,
// non-configurable — spyOn/defineProperty throw), so the suite stubs the
// sandbox-global `window` with a transparent Proxy intercepting ONLY
// `location` (same helper shape as auth.screens.test.tsx). window.google is a
// plain assignable property — set it on the real window before proxying; the
// proxy forwards it.

const GSI_SCRIPT_ID = "gsi-client-script";

interface GsiApiStub {
  initialize: Mock;
  renderButton: Mock;
}

function stubGoogleApi(): GsiApiStub {
  const api = { initialize: vi.fn(), renderButton: vi.fn() };
  (window as unknown as { google?: unknown }).google = {
    accounts: { id: api },
  };
  return api;
}

function stubLocationAssign() {
  const assignMock = vi.fn();
  vi.stubGlobal(
    "window",
    new Proxy(window, {
      get(target, prop) {
        if (prop === "location") {
          return { assign: assignMock };
        }
        return Reflect.get(target, prop);
      },
    }),
  );
  return assignMock;
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete (window as unknown as { google?: unknown }).google;
});

/** Fresh component + theme store from the SAME re-evaluated module registry. */
async function importComponentAndStore() {
  const [{ GoogleSignInButton }, { useTheme }] = await Promise.all([
    import("./GoogleSignInButton"),
    import("../stores/theme"),
  ]);
  return { GoogleSignInButton, useTheme };
}

describe("GoogleSignInButton — fallback lane", () => {
  it("missing env: the GIS lane stays inert — no script injection, anchor serves the door", async () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "");
    const { GoogleSignInButton } = await importComponentAndStore();
    render(<GoogleSignInButton />);
    // A turn of the event loop proves the lane never even starts.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.getElementById(GSI_SCRIPT_ID)).toBeNull();
    const anchor = screen.getByRole("button", {
      name: "Continue with Google",
    });
    expect(anchor.getAttribute("data-slot")).toBe("google-signin-fallback");
  });

  it("missing env: the anchor's click still navigates to the bare start URL — the door never dead-ends", async () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "");
    const assignMock = stubLocationAssign();
    const { GoogleSignInButton } = await importComponentAndStore();
    render(<GoogleSignInButton from="/chats/room-1" />);
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: "Continue with Google" }),
    );
    expect(assignMock).toHaveBeenCalledTimes(1);
    expect(assignMock).toHaveBeenCalledWith(
      "/api/auth/google/start?from=%2Fchats%2Froom-1",
    );
  });

  it("env present but no loadable API: the bounded timeout rejects and the anchor remains visible", async () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "test-client-id");
    // NO window.google — the injected script never becomes an API in jsdom
    // (external scripts are not fetched), so the bounded timeout is the
    // rejection path a blocked/offline script rides.
    vi.useFakeTimers();
    const { GoogleSignInButton } = await importComponentAndStore();
    render(<GoogleSignInButton />);
    // The script WAS injected (env present), then torn down by the timeout.
    expect(document.getElementById(GSI_SCRIPT_ID)).not.toBeNull();
    await vi.advanceTimersByTimeAsync(8000);
    expect(document.getElementById(GSI_SCRIPT_ID)).toBeNull();
    const anchor = screen.getByRole("button", {
      name: "Continue with Google",
    });
    expect(anchor.getAttribute("data-slot")).toBe("google-signin-fallback");
  });

  it("a loader rejection logs console.warn with the typed rejection reason; the anchor stays (D-16 fix 3)", async () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "test-client-id");
    // NO window.google — the bounded timeout is the rejection path a
    // blocked/offline script rides. 17-USER-SETUP.md:112's contingency checks
    // the browser console for the loader's diagnostics: the typed Errors
    // minted by the loader must surface on console.warn, and the anchor-stays
    // behavior is unchanged.
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers();
    const { GoogleSignInButton } = await importComponentAndStore();
    render(<GoogleSignInButton />);
    await vi.advanceTimersByTimeAsync(8000);
    // The rejection reason reaches warn (the empty catch logged nothing — RED
    // against the pre-fix code).
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const reason = warnSpy.mock.calls[0]?.[0] as Error;
    expect(reason).toBeInstanceOf(Error);
    expect(reason.message).toContain("GIS script did not load within 8000ms");
    // The anchor-stays behavior is byte-unchanged by this fix.
    expect(
      document.querySelector('[data-slot="google-signin-fallback"]'),
    ).not.toBeNull();
  });
});

describe("GoogleSignInButton — GIS lane (stubbed API)", () => {
  it("renderButton receives the unmanaged target and the exact UI-SPEC config; the anchor is hidden after the swap", async () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "test-client-id");
    const api = stubGoogleApi();
    const { GoogleSignInButton } = await importComponentAndStore();
    const { container } = render(<GoogleSignInButton />);
    // jsdom measures clientWidth as 0 (Pitfall 2) — stub the DESKTOP lane
    // (336, the reserved max-w-sm p-6 content width) on the TARGET div before
    // the swap's async continuation reads it, so the byte-exact width
    // assertion keeps pinning the door's official max under the
    // target-measured clamp (D-16 fix 2). The target is a w-full child of the
    // same reserved container, so the measured lane is identical.
    const target = container.querySelector(
      '[data-slot="google-signin-target"]',
    );
    if (!target) throw new Error("the unmanaged render target is missing");
    Object.defineProperty(target, "clientWidth", {
      value: 336,
      configurable: true,
    });
    await waitFor(() => expect(api.renderButton).toHaveBeenCalledTimes(1));
    expect(api.renderButton.mock.calls[0]?.[0]).toBe(target);
    expect(api.renderButton.mock.calls[0]?.[1]).toMatchObject({
      text: "continue_with",
      theme: "outline",
      size: "large",
      width: "336",
      locale: "en",
    });
    expect(typeof api.renderButton.mock.calls[0]?.[1]?.click_listener).toBe(
      "function",
    );
    // The exact-set contract (the task's fails_when): toMatchObject cannot see
    // EXTRA keys, so the config's own key list must be exactly the UI-SPEC set
    // plus the click listener — any added or removed key turns this red (no
    // One-Tap/FedCM/login-URI option can ride along; the anti-pattern grep is
    // the standing source gate, this is the runtime config gate).
    expect(
      Object.keys(api.renderButton.mock.calls[0]?.[1] ?? {}).sort(),
    ).toEqual(["click_listener", "locale", "size", "text", "theme", "width"]);
    // Re-pinned (G-17-1): the fallback is never deleted from the tree — it
    // stays mounted as a hidden-toggled sibling (hidden attribute set, so it
    // drops out of the accessibility tree and every getByRole pin survives).
    const fallback = container.querySelector(
      '[data-slot="google-signin-fallback"]',
    );
    expect(fallback).not.toBeNull();
    expect(fallback?.hasAttribute("hidden")).toBe(true);
    // Re-pinned (G-17-2, strengthened single-surface pin): queryByRole throws
    // on multiple matches, so this query resolving to exactly one element
    // whose data-slot is the overlay seam simultaneously proves the hidden
    // fallback stays role-absent AND pins the overlay's accessible name —
    // post-swap the ONLY accessible button named "Continue with Google" is
    // the capture overlay.
    const soleDoor = screen.queryByRole("button", {
      name: "Continue with Google",
    });
    expect(soleDoor?.getAttribute("data-slot")).toBe("google-signin-overlay");
  });

  it("the GIS lane width clamps to the measured container lane — 279 worst-case column (D-16 fix 2)", async () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "test-client-id");
    const api = stubGoogleApi();
    const { GoogleSignInButton } = await importComponentAndStore();
    const { container } = render(<GoogleSignInButton />);
    // jsdom measures clientWidth as 0 (Pitfall 2) — stub the 375px-viewport
    // worst-case lane (the 279px CardContent column) on the TARGET div before
    // the swap's async continuation reads it: render() returns after act
    // flushes the effect, and the .then continuation only runs on the next
    // microtask tick, so the synchronous stub lands first. The target div's
    // lane is identical to the outer container's (D-16 fix 2 reads the target
    // since the G-17-1 restructure).
    const target = container.querySelector(
      '[data-slot="google-signin-target"]',
    );
    if (!target) throw new Error("the unmanaged render target is missing");
    Object.defineProperty(target, "clientWidth", {
      value: 279,
      configurable: true,
    });
    await waitFor(() => expect(api.renderButton).toHaveBeenCalledTimes(1));
    // The container-measured clamp (17-UI-REVIEW fix 1): the Google-owned
    // 336px iframe must not spill out of a narrower lane.
    expect(api.renderButton.mock.calls[0]?.[1]?.width).toBe("279");
  });

  it("a partial API without callable renderButton leaves the fallback anchor mounted and the overlay absent — the visible fallback still navigates (D-16 fix 1, 17-REVIEW WR-01, G-17-2)", async () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "test-client-id");
    // The stub-google-api pattern extended to the FAILURE shape: initialize is
    // present (the loader's feature-detect passes) but renderButton is ABSENT —
    // a partial/foreign API object. 17-REVIEW WR-01: the unconditional
    // pre-renderButton DOM clear detaches the anchor before the throw, and the
    // swallowing catch leaves an empty slot for the component's lifetime — the
    // guard must keep the anchor serving the door instead.
    const api = { initialize: vi.fn() } as unknown as GsiApiStub;
    (window as unknown as { google?: unknown }).google = {
      accounts: { id: api },
    };
    const assignMock = stubLocationAssign();
    const { GoogleSignInButton } = await importComponentAndStore();
    render(<GoogleSignInButton />);
    // The loader resolved through the feature-detect path (initialize called
    // once) — the swap effect then met the partial API. The anchor must STILL
    // be mounted with its data-slot: no DOM mutation may precede the guard.
    // Bare-assertion failure shape (the 17-02 lesson): querySelector keeps RED
    // a scalar null-check — getByRole's element error embeds a prettyDOM dump
    // that broke TAP evidence parseability.
    await waitFor(() => expect(api.initialize).toHaveBeenCalledTimes(1));
    const anchor = document.querySelector(
      '[data-slot="google-signin-fallback"]',
    );
    expect(anchor).not.toBeNull();
    expect(anchor?.getAttribute("data-slot")).toBe("google-signin-fallback");
    // The swap never succeeded, so the capture overlay must NOT exist — the
    // visible fallback owns the lane while the swap is pending (G-17-2's
    // pre-swap contract). Bare-scalar absence pin.
    const overlay = document.querySelector(
      '[data-slot="google-signin-overlay"]',
    );
    expect(overlay).toBeNull();
    // The pre-swap fallback click still navigates full-page — the visible
    // fallback handles its own clicks natively while the swap never succeeded.
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: "Continue with Google" }),
    );
    expect(assignMock).toHaveBeenCalledTimes(1);
    expect(assignMock).toHaveBeenCalledWith("/api/auth/google/start");
  });

  it("initialize is called exactly once per page across a double mount (Pitfall 3)", async () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "test-client-id");
    const api = stubGoogleApi();
    const { GoogleSignInButton } = await importComponentAndStore();
    const first = render(<GoogleSignInButton />);
    await waitFor(() => expect(api.renderButton).toHaveBeenCalledTimes(1));
    first.unmount();
    render(<GoogleSignInButton />);
    await waitFor(() => expect(api.renderButton).toHaveBeenCalledTimes(2));
    // The singleton reused the loaded result: one initialize, no second
    // script element, renderButton re-issued per mount.
    expect(api.initialize).toHaveBeenCalledTimes(1);
    expect(api.initialize).toHaveBeenCalledWith({
      client_id: "test-client-id",
    });
    expect(document.querySelectorAll(`#${GSI_SCRIPT_ID}`)).toHaveLength(0);
  });

  it("the click_listener navigates full-page with the validated from carrier — junk from fails closed to the bare URL", async () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "test-client-id");
    const api = stubGoogleApi();
    const assignMock = stubLocationAssign();
    const { GoogleSignInButton } = await importComponentAndStore();
    const validated = render(<GoogleSignInButton from="/chats/room-1" />);
    await waitFor(() => expect(api.renderButton).toHaveBeenCalledTimes(1));
    const clickListener = api.renderButton.mock.calls[0]?.[1]
      ?.click_listener as () => void;
    clickListener();
    expect(assignMock).toHaveBeenCalledWith(
      "/api/auth/google/start?from=%2Fchats%2Froom-1",
    );
    validated.unmount();
    cleanup();

    const junk = render(<GoogleSignInButton from="/\\evil.com" />);
    await waitFor(() => expect(api.renderButton).toHaveBeenCalledTimes(2));
    const junkListener = api.renderButton.mock.calls[1]?.[1]
      ?.click_listener as () => void;
    junkListener();
    expect(assignMock).toHaveBeenLastCalledWith("/api/auth/google/start");
    junk.unmount();
  });

  it("theme flip re-issues renderButton into the same unmanaged target with outline_dark while the capture overlay persists and initialize stays single-call", async () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "test-client-id");
    const api = stubGoogleApi();
    const assignMock = stubLocationAssign();
    const { GoogleSignInButton, useTheme } = await importComponentAndStore();
    const { container } = render(<GoogleSignInButton />);
    await waitFor(() => expect(api.renderButton).toHaveBeenCalledTimes(1));
    expect(api.renderButton.mock.calls[0]?.[1]?.theme).toBe("outline");

    useTheme.setState({ resolved: "dark" });
    await waitFor(() => expect(api.renderButton).toHaveBeenCalledTimes(2));
    // The swap re-issued into the SAME unmanaged target div (the real script
    // clears its container itself — the G-17-1 field diagnosis — so the
    // re-issue re-renders single-surface; 18-REVIEW WR-01 resolved
    // structurally), with the dark theme, and initialize stayed single-call
    // (A5).
    expect(api.renderButton.mock.calls[1]?.[1]?.theme).toBe("outline_dark");
    expect(api.renderButton.mock.calls[1]?.[0]).toBe(
      container.querySelector('[data-slot="google-signin-target"]'),
    );
    expect(api.initialize).toHaveBeenCalledTimes(1);
    // Theme-flip persistence (G-17-2 property 3): the React-managed capture
    // overlay survives the effect re-run — renderButton re-issues into the
    // unmanaged target underneath while the overlay keeps owning the click.
    // Presence scalar FIRST (the 17-02 lesson) — at HEAD this is a clean RED.
    const overlay = container.querySelector(
      '[data-slot="google-signin-overlay"]',
    );
    expect(overlay).not.toBeNull();
    const user = userEvent.setup();
    await user.click(overlay!);
    expect(assignMock).toHaveBeenCalledTimes(1);
    expect(assignMock).toHaveBeenCalledWith("/api/auth/google/start");
    // Re-pinned (G-17-1): the fallback is never deleted from the tree — it
    // stays mounted as a hidden-toggled sibling (hidden attribute set, so it
    // drops out of the accessibility tree and every getByRole pin survives).
    const fallback = container.querySelector(
      '[data-slot="google-signin-fallback"]',
    );
    expect(fallback).not.toBeNull();
    expect(fallback?.hasAttribute("hidden")).toBe(true);
    // Re-pinned (G-17-2, strengthened single-surface pin): the query finding
    // exactly one element — the overlay seam — IS the persistence proof (it
    // survived the effect re-run) and simultaneously proves the hidden
    // fallback stays role-absent after the flip.
    const soleDoor = screen.queryByRole("button", {
      name: "Continue with Google",
    });
    expect(soleDoor?.getAttribute("data-slot")).toBe("google-signin-overlay");
  });

  it("a container-clearing renderButton — the real GIS mutation — cannot gut the React root (G-17-1)", async () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "test-client-id");
    const api = stubGoogleApi();
    // Mirror the REAL GIS mutation observed in the field (G-17-1): renderButton
    // imperatively CLEARS the element it receives and appends its own node.
    // jsdom never fetches the external script (Pitfall 7), so a stub that
    // reproduces the real DOM behavior is the only way CI can see the crash
    // class — a no-op stub is blind to exactly the mutation that blanked /auth
    // (the clear gutted the React-managed fallback, then the gisReady commit
    // threw NotFoundError and React unmounted the whole root).
    api.renderButton.mockImplementation((target: HTMLElement) => {
      target.replaceChildren();
      const gisNode = document.createElement("div");
      gisNode.setAttribute("data-testid", "gis-button-node");
      target.appendChild(gisNode);
    });
    const { GoogleSignInButton } = await importComponentAndStore();
    const { container } = render(<GoogleSignInButton />);
    await waitFor(() => expect(api.renderButton).toHaveBeenCalledTimes(1));
    // Post-commit invariants: Google's node landed INSIDE the dedicated
    // unmanaged target — React never manages the target's children, so the
    // clear/append cannot touch a React-managed node...
    const target = container.querySelector(
      '[data-slot="google-signin-target"]',
    );
    expect(target).not.toBeNull();
    expect(
      target?.querySelector('[data-testid="gis-button-node"]'),
    ).not.toBeNull();
    // ...the fallback is never deleted from the tree — it stays mounted as a
    // hidden-toggled sibling (hidden attribute set, therefore role-absent)...
    const fallback = container.querySelector(
      '[data-slot="google-signin-fallback"]',
    );
    expect(fallback).not.toBeNull();
    expect(fallback?.hasAttribute("hidden")).toBe(true);
    // Re-pinned (G-17-2, strengthened single-surface pin): the query resolving
    // to exactly the overlay seam additionally proves the overlay SURVIVES a
    // container-clearing renderButton — it is React-managed, outside the
    // target the script clears — and remains the only accessible door.
    const soleDoor = screen.queryByRole("button", {
      name: "Continue with Google",
    });
    expect(soleDoor?.getAttribute("data-slot")).toBe("google-signin-overlay");
    // ...and the outer seam is still mounted — the React root never unmounted.
    expect(
      container.querySelector('[data-slot="google-signin"]'),
    ).not.toBeNull();
  });

  it("the capture overlay owns the click after the swap — exactly one navigation, GIS's own surface never fires (G-17-2)", async () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "test-client-id");
    const api = stubGoogleApi();
    const assignMock = stubLocationAssign();
    const { GoogleSignInButton } = await importComponentAndStore();
    const { container } = render(<GoogleSignInButton from="/chats/room-1" />);
    // jsdom measures clientWidth as 0 (Pitfall 2) — the established
    // target-lane stub keeps the swap on the desktop-lane shape.
    const target = container.querySelector(
      '[data-slot="google-signin-target"]',
    );
    if (!target) throw new Error("the unmanaged render target is missing");
    Object.defineProperty(target, "clientWidth", {
      value: 336,
      configurable: true,
    });
    await waitFor(() => expect(api.renderButton).toHaveBeenCalledTimes(1));
    // Bare-scalar FIRST (the 17-02 lesson): the overlay seam's presence and
    // contract, then the interception proof. At HEAD every assertion below the
    // swap is RED — the overlay does not exist yet, so the presence scalar
    // fails with a clean AssertionError.
    const overlay = container.querySelector(
      '[data-slot="google-signin-overlay"]',
    );
    expect(overlay).not.toBeNull();
    expect(overlay?.getAttribute("role")).toBe("button");
    expect(overlay?.getAttribute("aria-label")).toBe("Continue with Google");
    expect(overlay?.getAttribute("tabindex")).toBe("0");
    // The overlay is NEVER a child of the target div (G-17-1's invariant) and
    // its positioning host is the outer google-signin container.
    expect(target.contains(overlay!)).toBe(false);
    expect(overlay?.closest('[data-slot="google-signin"]') ?? null).toBe(
      container.querySelector('[data-slot="google-signin"]'),
    );
    // Click ownership: EXACTLY ONE assign to the from-carrier start URL — the
    // count of 1 proves the config's click listener was not additionally
    // invoked (both surfaces navigate through the same assign; Google's
    // cross-origin iframe never received a pointer event to fire its own).
    const user = userEvent.setup();
    await user.click(overlay!);
    expect(assignMock).toHaveBeenCalledTimes(1);
    expect(assignMock).toHaveBeenCalledWith(
      "/api/auth/google/start?from=%2Fchats%2Froom-1",
    );
  });

  it("the overlay is keyboard-operable — Enter and Space drive the same navigation (G-17-2)", async () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "test-client-id");
    const api = stubGoogleApi();
    const assignMock = stubLocationAssign();
    const { GoogleSignInButton } = await importComponentAndStore();
    render(<GoogleSignInButton />);
    await waitFor(() => expect(api.renderButton).toHaveBeenCalledTimes(1));
    // Presence scalar FIRST (the 17-02 lesson) — at HEAD this is the clean RED
    // (no overlay seam exists yet).
    const overlay = document.querySelector(
      '[data-slot="google-signin-overlay"]',
    );
    expect(overlay).not.toBeNull();
    // The keyboard contract matches the click contract: the GIS iframe's own
    // accessibility is unreachable cross-origin, so the overlay carries it.
    // (From is absent here, so both keys fail closed to the bare start URL.)
    const user = userEvent.setup();
    (overlay as HTMLElement).focus();
    await user.keyboard("{Enter}");
    expect(assignMock).toHaveBeenCalledTimes(1);
    expect(assignMock).toHaveBeenCalledWith("/api/auth/google/start");
    await user.keyboard(" ");
    expect(assignMock).toHaveBeenCalledTimes(2);
    expect(assignMock).toHaveBeenLastCalledWith("/api/auth/google/start");
  });
});
