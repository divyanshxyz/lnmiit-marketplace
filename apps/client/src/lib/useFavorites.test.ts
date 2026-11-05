import { type SessionUser } from "@lnm/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../stores/session";
import { useFavoriteSlugs, useFavoriteToggle } from "./useFavorites";

// WR-01 closure regression (05-04, the open 04-REVIEW advisory): the favorites
// toggle's rollback must be IDENTITY-SAFE. TanStack v5 updates a PENDING
// mutation's options in place on every re-render (mutationObserver setOptions),
// so a session-expiry 401 flipping the store mid-flight re-renders this hook
// and the per-render `userId` closures in onError/onSettled would retarget the
// rollback to the WRONG cache key — the old identity's optimistic data would
// never roll back and the new identity's entry would be corrupted with it.
// The fix carries the tap-time keys + snapshots through the mutation CONTEXT
// (onMutate -> { prevIds, prevItems, idsKey, itemsKey }) and purges the whole
// favorites subtree on identity transitions (Pattern 8 defense-in-depth).
//
// Harness: the established pattern (fresh retry-false QueryClient +
// QueryClientProvider), a hook probe rendered via createElement (this file is
// .ts — no JSX), and a controllable deferred fetch so the test settles the
// failure exactly when the scenario needs it.

const USER_A: SessionUser = {
  id: "uA",
  email: "a@lnmiit.ac.in",
  displayName: "User A",
  hostel: "BH1",
  batch: 2023,
  // D-02 (06-03) session-role widening: the fixtures are non-admins — the STUDENT
  // default's explicit form (favorites behavior is role-blind).
  role: "STUDENT",
};

const USER_B: SessionUser = {
  id: "uB",
  email: "b@lnmiit.ac.in",
  displayName: "User B",
  hostel: "GH",
  batch: 2024,
  role: "STUDENT",
};

function jsonRes(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  useSession.setState({ status: "loading", user: null });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.setState({ status: "loading", user: null });
});

function renderFavoritesHarness() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let current: ReturnType<typeof useFavoriteToggle> | undefined;
  function Probe() {
    // Both favorites hooks mount the identity-transition purge — real surfaces
    // (feed cards, detail, saved page) mount the same pair.
    useFavoriteSlugs();
    current = useFavoriteToggle();
    return null;
  }
  render(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(Probe),
    ),
  );
  return {
    queryClient,
    toggle: () => {
      if (!current) throw new Error("probe never mounted");
      return current;
    },
  };
}

describe("useFavoriteToggle — WR-01 identity-safe rollback", () => {
  it("rolls back from the CONTEXT-carried snapshot when the identity flips mid-flight; the new identity's keys hold no favorites data", async () => {
    useSession.setState({ status: "authenticated", user: USER_A });
    const stub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === "/api/favorites/new-slug" && init?.method === "POST") {
        return deferredPost;
      }
      if (path === "/api/favorites/ids")
        return jsonRes({ slugs: ["kept-slug"] });
      return jsonRes({}, 404);
    });
    let release!: (res: Response) => void;
    const deferredPost = new Promise<Response>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal("fetch", stub);

    const { queryClient, toggle } = renderFavoritesHarness();
    // A's pre-tap snapshot is loaded (ids via the query, items primed).
    await waitFor(() =>
      expect(queryClient.getQueryData(["favorites", "ids", "uA"])).toEqual([
        "kept-slug",
      ]),
    );
    queryClient.setQueryData(["favorites", "items", "uA"], { items: [] });

    // Tap: the optimistic add lands on A's identity-scoped key.
    toggle().mutate({ slug: "new-slug", saved: false });
    await waitFor(() =>
      expect(queryClient.getQueryData(["favorites", "ids", "uA"])).toEqual([
        "kept-slug",
        "new-slug",
      ]),
    );

    // The session-expiry race: the identity flips while the toggle is in
    // flight. Flush the re-render (and the purge effect) BEFORE settling so
    // the ordering is deterministic.
    useSession.getState().setAnonymous();
    await act(async () => {});
    await waitFor(() => expect(useSession.getState().user).toBeNull());
    await act(async () => {});

    // Settle the failure.
    release(jsonRes({ error: { code: "INTERNAL", message: "boom" } }, 500));
    await waitFor(() => expect(toggle().isError).toBe(true));

    // The OLD identity's keys rolled back from the CONTEXT-carried snapshot —
    // the optimistic "new-slug" is gone, the pre-tap state is restored.
    await waitFor(() =>
      expect(queryClient.getQueryData(["favorites", "ids", "uA"])).toEqual([
        "kept-slug",
      ]),
    );
    // The NEW identity's keys hold NO favorites data: the purge ran, and the
    // rollback did NOT retarget onto it (the per-render-closure bug would
    // leave A's optimistic entry stranded AND write the snapshot here).
    expect(
      queryClient.getQueryData(["favorites", "ids", null]),
    ).toBeUndefined();
    expect(
      queryClient.getQueryData(["favorites", "items", null]),
    ).toBeUndefined();
  });

  it("rolls BOTH snapshots back on failure when the identity is stable (the 04-05 contract via context keys)", async () => {
    useSession.setState({ status: "authenticated", user: USER_A });
    let release!: (res: Response) => void;
    const deferredPost = new Promise<Response>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path === "/api/favorites/new-slug" && init?.method === "POST") {
          return deferredPost;
        }
        if (path === "/api/favorites/ids")
          return jsonRes({ slugs: ["kept-slug"] });
        return jsonRes({}, 404);
      }),
    );

    const { queryClient, toggle } = renderFavoritesHarness();
    await waitFor(() =>
      expect(queryClient.getQueryData(["favorites", "ids", "uA"])).toEqual([
        "kept-slug",
      ]),
    );
    const prevItems = { items: [] };
    queryClient.setQueryData(["favorites", "items", "uA"], prevItems);

    toggle().mutate({ slug: "new-slug", saved: false });
    await waitFor(() =>
      expect(queryClient.getQueryData(["favorites", "ids", "uA"])).toEqual([
        "kept-slug",
        "new-slug",
      ]),
    );

    release(jsonRes({ error: { code: "INTERNAL", message: "boom" } }, 500));
    await waitFor(() => expect(toggle().isError).toBe(true));

    await waitFor(() =>
      expect(queryClient.getQueryData(["favorites", "ids", "uA"])).toEqual([
        "kept-slug",
      ]),
    );
    expect(queryClient.getQueryData(["favorites", "items", "uA"])).toEqual(
      prevItems,
    );
  });
});

describe("useFavorites identity-transition purge (WR-01 defense-in-depth)", () => {
  it("purges the favorites subtree on logout (identity -> null)", async () => {
    useSession.setState({ status: "authenticated", user: USER_A });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes({ slugs: [] })),
    );
    const { queryClient } = renderFavoritesHarness();
    queryClient.setQueryData(["favorites", "ids", "uA"], ["kept-slug"]);
    queryClient.setQueryData(["favorites", "items", "uA"], { items: [] });
    expect(
      queryClient.getQueryCache().findAll({ queryKey: ["favorites"] }),
    ).toHaveLength(2);

    useSession.getState().setAnonymous();
    await waitFor(() =>
      expect(
        queryClient.getQueryCache().findAll({ queryKey: ["favorites"] }),
      ).toHaveLength(0),
    );
  });

  it("purges the favorites subtree on an account switch (identity uA -> uB)", async () => {
    useSession.setState({ status: "authenticated", user: USER_A });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes({ slugs: [] })),
    );
    const { queryClient } = renderFavoritesHarness();
    queryClient.setQueryData(["favorites", "ids", "uA"], ["kept-slug"]);
    expect(
      queryClient.getQueryCache().findAll({ queryKey: ["favorites"] }),
    ).toHaveLength(1);

    useSession.setState({ status: "authenticated", user: USER_B });
    await waitFor(() =>
      expect(
        queryClient.getQueryCache().findAll({ queryKey: ["favorites"] }),
      ).toHaveLength(0),
    );
  });
});
