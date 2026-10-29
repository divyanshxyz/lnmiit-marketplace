import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { useSession } from "./stores/session";

// Render smoke (SC3 client side) + the 02-05 Task 3 chrome behavior: server-render
// the loading splash, and prove the header's "Log out" (AUTH-03: from any page, no
// confirmation) calls the logout endpoint and lands anonymous on the request screen.
// The imports prove @lnm/shared resolves from the client workspace.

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
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );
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
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );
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
});
