// WR-01 (21-REVIEW): the landing chunk is the tree's only runtime fetch, and
// a rejected dynamic import used to be fatal twice over — React.lazy cached
// the rejection on the lazy type (nothing ever retried; navigating away and
// back re-threw) and the error unmounted the WHOLE root (no ErrorBoundary
// existed anywhere; main.tsx renders <App /> bare). This suite owns the
// failure surface through App itself.
//
// The landing module is mocked to REJECT EVERY import, so the suite pins the
// recovery MECHANICS against a persistently failing chunk: the route-scoped
// boundary catch (the root stays mounted), the two recovery affordances, and
// the retry RE-ISSUING the import (an exact attempt census). The
// recovered-mount path is pinned by App.test.tsx's real-module landing cases
// — the same LandingRoute machinery through a resolving import. This suite
// deliberately does NOT drive a resolving retry: a lazy payload resolving
// after a boundary-caught rejection wedges React 19's act scheduler under
// jsdom (the reveal render never runs and the event loop's timer queue spins
// hot), so the re-catch path is exercised instead.
//
// Assertions ride bare querySelector/queryBy* reads OUTSIDE waitFor (the
// 17-02 evidence-parseability lesson) with the house bounded act-flush loop
// (the 19-04 404-CTA pin's idiom) — a RED failure is a bare AssertionError.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { useSession } from "./stores/session";

// Socket seam stub (verbatim from App.test.tsx): the bridge lives at the App
// root, so every render would otherwise dial a real socket.io handshake from
// jsdom. These tests assert chunk-failure recovery, not the socket.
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

// The landing chunk mock: EVERY import rejects. The attempt census is exact:
// 1 = the module-scope prefetch, 2 = the first route attempt (case 1),
// 3 = the case-2 remount's fresh attempt, 4 = the case-2 retry (the
// handler's eager re-issue, shared with the remounted lazy by the cleared
// record — same-tick semantics make the sharing deterministic).
const chunkState = vi.hoisted(() => ({ attempts: 0 }));
vi.mock("./landing/LandingPage", () => {
  chunkState.attempts += 1;
  throw new Error("simulated landing chunk fetch failure (WR-01)");
});

// Anonymous session seed (the LandingPage.test.tsx idiom): the landing route
// needs no session, but App still fires the boot /me — stubbed to a bare 404
// below (the store flips anonymous either way).
function seedAnonymous() {
  useSession.setState({ status: "anonymous", user: null });
}

// Interactive App render (the App.test.tsx idiom): the root reads the
// QueryClient, so a provider is required.
function renderApp() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false } },
        })
      }
    >
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// The house bounded act-flush loop (the 19-04 404-CTA pin's idiom): observes
// the async chunk-failure cascade; the assertions that follow stay OUTSIDE
// the loop so a RED failure is a bare AssertionError.
async function flushUntil(seen: () => boolean) {
  for (let i = 0; i < 20 && !seen(); i += 1) {
    // The pre-fix tree has NO boundary — React 19's act rethrows uncaught
    // render errors from its scope, so the rejected chunk import escapes
    // right here (the WR-01 defect itself). Swallowing it keeps the RED
    // failure a bare AssertionError on the pins below — the defect's own
    // signature still shows in the run's uncaught-error + unhandled-
    // rejection output. Once the boundary exists no error escapes act, so
    // nothing is masked in GREEN.
    try {
      await act(async () => {});
    } catch {
      // The rejected chunk escaped the tree — evidence, not a harness error.
    }
  }
}

describe("landing chunk failure recovery (WR-01, 21-REVIEW)", () => {
  beforeEach(() => {
    seedAnonymous();
    // jsdom persists document.title across cases — reset (house rule).
    document.title = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({}), {
            status: 404,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("a rejected landing import leaves the root mounted behind the route-scoped boundary with the recovery affordances", async () => {
    renderApp();
    // The prefetch (module scope) and the route's first lazy attempt both
    // reject: the boundary must catch (the ROOT must stay mounted) and the
    // recovery fallback must carry the two affordances.
    await flushUntil(
      () => document.querySelector('[data-slot="error-state"]') !== null,
    );
    expect(document.querySelector('[data-slot="error-state"]')).not.toBeNull();
    // Affordance 1: the retry action (re-issues the import).
    const retry = screen.queryByRole("button", { name: "Try again" });
    expect(retry).not.toBeNull();
    // Affordance 2: the Browse listings escape hatch to /browse (the
    // landing is OUTSIDE AppShell — no nav otherwise).
    const browse = screen.queryByRole("link", { name: "Browse listings" });
    expect(browse).not.toBeNull();
    expect(browse?.getAttribute("href")).toBe("/browse");
    // Attempt census: the module-scope prefetch + the route's first lazy
    // attempt — exactly one fetch per consumer, no retry storm.
    expect(chunkState.attempts).toBe(2);
  });

  it("the retry affordance re-issues the import and the boundary re-catches while the chunk keeps failing (root never unmounted)", async () => {
    renderApp();
    await flushUntil(
      () => document.querySelector('[data-slot="error-state"]') !== null,
    );
    expect(document.querySelector('[data-slot="error-state"]')).not.toBeNull();
    // Census so far: prefetch + this mount's fresh attempt (the cleared
    // record turns the remount into a real re-fetch, never a cached replay).
    const preRetryAttempts = chunkState.attempts;
    expect(preRetryAttempts).toBe(3);
    const retry = screen.queryByRole("button", { name: "Try again" });
    expect(retry).not.toBeNull();
    fireEvent.click(retry as HTMLElement);
    // The re-issued import fails again under this mock: the boundary must
    // RE-CATCH — the fallback returns, the root is STILL mounted behind it.
    await flushUntil(
      () => document.querySelector('[data-slot="error-state"]') !== null,
    );
    expect(chunkState.attempts).toBe(preRetryAttempts + 1);
    expect(document.querySelector('[data-slot="error-state"]')).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeNull();
  });
});
