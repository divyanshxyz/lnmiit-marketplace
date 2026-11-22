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
import {
  BATCH_MAX_ENTRY_YEAR,
  BATCH_MIN_ENTRY_YEAR,
  CAMPUS_HINT_COPY,
  OAUTH_LANDING_CODES,
  OAUTH_LANDING_COPY,
  SESSION_ENDED_COPY,
  campusOtpMailCopy,
  isSafeReturnPath,
} from "@lnm/shared";
import {
  beforeAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { batchLabel } from "../lib/batchLabel";
import { CompleteProfileScreen } from "./CompleteProfileScreen";
import { ProfileScreen } from "./ProfileScreen";
import { RequireAuth } from "./RequireAuth";
import { RequestOtpScreen } from "./RequestOtpScreen";
import { VerifyOtpScreen } from "./VerifyOtpScreen";
import { apiFetch } from "../lib/apiFetch";
import { useSession } from "../stores/session";

// UI-consideration rows made checkable (02-05 Task 1): splash-while-loading,
// inline campus rejection without a network round-trip, no auto-submit on the OTP
// input, store transitions driven by the shared contract, and apiFetch's
// single-flight refresh (Pitfall 1's client half).

const SESSION_PAYLOAD = {
  user: {
    id: "u1",
    email: "student@lnmiit.ac.in",
    displayName: null,
    hostel: null,
    batch: null,
  },
  profileComplete: false,
};

function resetStore() {
  useSession.setState({ status: "loading", user: null });
}

// jsdom lacks elementFromPoint; input-otp's focus/selection timer calls it after
// the test body — stub it so the suite has no unhandled post-test exception.
beforeAll(() => {
  document.elementFromPoint = () => null;
});

beforeEach(() => {
  resetStore();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("RequireAuth splash", () => {
  it("renders the splash — never the children — while the session check is loading", () => {
    const { container } = render(
      <MemoryRouter>
        <RequireAuth>
          <div>protected content</div>
        </RequireAuth>
      </MemoryRouter>,
    );
    expect(container.querySelector('[data-slot="skeleton"]')).not.toBeNull();
    expect(screen.queryByText("protected content")).toBeNull();
  });

  it("renders children once authenticated", () => {
    useSession.setState({ status: "authenticated", user: null });
    render(
      <MemoryRouter>
        <RequireAuth>
          <div>protected content</div>
        </RequireAuth>
      </MemoryRouter>,
    );
    expect(screen.getByText("protected content")).toBeTruthy();
  });
});

describe("RequestOtpScreen inline campus validation", () => {
  it("shows the campus copy for a gmail.com address without firing fetch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <RequestOtpScreen />
      </MemoryRouter>,
    );
    await user.type(screen.getByLabelText("Campus email"), "student@gmail.com");
    await user.click(screen.getByRole("button", { name: "Send code" }));
    // Re-pinned (15-02): the assertion consumes the IMPORTED D-05 constant —
    // byte-identity by construction; a re-typed string in either place turns red.
    expect(await screen.findByText(CAMPUS_HINT_COPY)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("admits a branch-subdomain address — the inline refine consumes the WIDENED matcher, so no hint renders and the request fires (GATE-01 client half)", async () => {
    // The gmail probe above only proves rejection — which the OLD exact-root
    // refine also did. This probe is the discriminator: a client-side re-narrow
    // (a private exact-root gate) would wrongly hint valid branch-domain students;
    // the widened shared matcher must let them through to the server untouched.
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          message: campusOtpMailCopy("26uad23@cse.lnmiit.ac.in"),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <RequestOtpScreen />
      </MemoryRouter>,
    );
    await user.type(
      screen.getByLabelText("Campus email"),
      "26uad23@cse.lnmiit.ac.in",
    );
    await user.click(screen.getByRole("button", { name: "Send code" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("/api/auth/request-otp");
    expect(screen.queryByText(CAMPUS_HINT_COPY)).toBeNull();
  });

  it("renders no gate copy for an empty submit — the format check fails before the refine, and fetch is never called", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <RequestOtpScreen />
      </MemoryRouter>,
    );
    await user.click(screen.getByRole("button", { name: "Send code" }));
    // The empty string dies at z.email() — the D-05 hint must NOT render for a
    // degenerate input (it is copy for a well-formed non-campus address only).
    expect(screen.queryByText(CAMPUS_HINT_COPY)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("VerifyOtpScreen no auto-submit", () => {
  it("does not call fetch on full entry — only after clicking Verify & continue", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(SESSION_PAYLOAD), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: "/auth/verify",
            state: { email: "student@lnmiit.ac.in" },
          },
        ]}
      >
        <VerifyOtpScreen />
      </MemoryRouter>,
    );
    const otpInput = screen.getByRole("textbox");
    await user.type(otpInput, "123456");
    expect(fetchMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Verify & continue" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/auth/verify-otp");
    expect(useSession.getState().status).toBe("needs-profile");
  });
});

describe("session store transitions", () => {
  it("goes loading -> needs-profile -> authenticated from parsed payloads", () => {
    expect(useSession.getState().status).toBe("loading");
    useSession.getState().setSession(SESSION_PAYLOAD);
    expect(useSession.getState().status).toBe("needs-profile");
    useSession
      .getState()
      .setSession({ ...SESSION_PAYLOAD, profileComplete: true });
    expect(useSession.getState().status).toBe("authenticated");
    useSession.getState().setAnonymous();
    expect(useSession.getState().status).toBe("anonymous");
    expect(useSession.getState().user).toBeNull();
  });

  it("rejects payloads that do not match the shared contract", () => {
    expect(() => useSession.getState().setSession({ user: {} })).toThrow();
    expect(useSession.getState().status).toBe("loading");
  });
});

describe("apiFetch single-flight refresh", () => {
  it("two parallel 401s trigger exactly ONE refresh call, then both replays succeed", async () => {
    let recordsCalls = 0;
    let refreshCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/refresh") {
        refreshCalls += 1;
        return new Response("{}", { status: 200 });
      }
      recordsCalls += 1;
      if (recordsCalls <= 2) {
        return new Response("{}", { status: 401 });
      }
      return new Response("{}", { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const [a, b] = await Promise.all([
      apiFetch("/api/records"),
      apiFetch("/api/records"),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(refreshCalls).toBe(1);
    expect(recordsCalls).toBe(4); // 2 initial 401s + 2 successful replays
  });
});

// ---------------------------------------------------------------------------
// 02-05 Task 3: profile display/edit, badges, and the logout behaviors.
// ---------------------------------------------------------------------------

const PROFILE_USER = {
  id: "u2",
  email: "student@lnmiit.ac.in",
  displayName: "Test Student",
  hostel: "BH1" as const,
  batch: 2023,
  // D-02 (06-03) session-role widening: non-admin fixture — the STUDENT default's
  // explicit form (no profile surface is role-gated).
  role: "STUDENT" as const,
};

function jsonRes(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderProfile() {
  return render(
    <MemoryRouter>
      <ProfileScreen />
    </MemoryRouter>,
  );
}

describe("ProfileScreen badges (E5)", () => {
  it("renders Verified/hostel/batch in fixed order, batch as 2023-27 format", () => {
    useSession.setState({ status: "authenticated", user: PROFILE_USER });
    const { container } = renderProfile();
    const badges = Array.from(
      container.querySelectorAll('[data-slot="badge"]'),
    ).map((b) => b.textContent);
    expect(badges).toEqual(["Verified", "BH1", "2023–27"]);
  });

  it("omits a badge whose backing field is null — no placeholder chip", () => {
    useSession.setState({
      status: "authenticated",
      user: { ...PROFILE_USER, batch: null, hostel: null },
    });
    const { container } = renderProfile();
    const badges = Array.from(
      container.querySelectorAll('[data-slot="badge"]'),
    ).map((b) => b.textContent);
    expect(badges).toEqual(["Verified"]);
    expect(container.textContent).not.toContain("Select your");
  });

  it("wraps the badge row via flex-wrap", () => {
    useSession.setState({ status: "authenticated", user: PROFILE_USER });
    const { container } = renderProfile();
    expect(
      container.querySelector(".flex-wrap.items-center.gap-2"),
    ).not.toBeNull();
  });
});

describe("ProfileScreen edit form", () => {
  it("prefills current values and Discard returns to the read card", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    useSession.setState({ status: "authenticated", user: PROFILE_USER });
    const user = userEvent.setup();
    const { container } = renderProfile();
    await user.click(screen.getByRole("button", { name: "Edit profile" }));
    const nameInput = screen.getByLabelText("Display name") as HTMLInputElement;
    expect(nameInput.value).toBe("Test Student");
    expect(screen.getByText("BH1")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(container.querySelectorAll('[data-slot="badge"]').length).toBe(3);
  });

  it("saves changes through PUT /api/users/me and returns to the read card", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/users/me") {
        return jsonRes({
          user: { ...PROFILE_USER, displayName: "New Name" },
          profileComplete: true,
        });
      }
      return jsonRes({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    useSession.setState({ status: "authenticated", user: PROFILE_USER });
    const user = userEvent.setup();
    renderProfile();
    await user.click(screen.getByRole("button", { name: "Edit profile" }));
    await user.clear(screen.getByLabelText("Display name"));
    await user.type(screen.getByLabelText("Display name"), "New Name");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(useSession.getState().user?.displayName).toBe("New Name"),
    );
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/users/me");
    expect(screen.getByRole("button", { name: "Edit profile" })).toBeTruthy();
  });
});

describe("ProfileScreen logout everywhere (D-03)", () => {
  it("requires the confirm step before calling the endpoint", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) =>
      jsonRes({ message: "Logged out everywhere." }),
    );
    vi.stubGlobal("fetch", fetchMock);
    useSession.setState({ status: "authenticated", user: PROFILE_USER });
    const user = userEvent.setup();
    renderProfile();
    await user.click(
      screen.getByRole("button", { name: "Log out everywhere" }),
    );
    // The dialog must be up BEFORE any network call happens.
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText("Log out everywhere?")).toBeTruthy();
    expect(
      screen.getByText(
        "This signs you out on every device. You'll need to request a new email code to sign in again.",
      ),
    ).toBeTruthy();
    // The dialog's confirm button is the SECOND "Log out everywhere" button.
    const confirms = screen.getAllByRole("button", {
      name: "Log out everywhere",
    });
    await user.click(confirms[confirms.length - 1]!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(String(fetchMock.mock.calls[0]?.[0] ?? "")).toBe(
      "/api/auth/logout-all",
    );
    expect(useSession.getState().status).toBe("anonymous");
  });
});

describe("session-ended recovery (E7)", () => {
  it("mounts the session-ended Alert on the request screen via router state", () => {
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: "/auth",
            state: { sessionEnded: true },
          },
        ]}
      >
        <RequestOtpScreen />
      </MemoryRouter>,
    );
    // Re-pinned (15-02): the D-06 constant imported from shared — never re-typed.
    expect(screen.getByText(SESSION_ENDED_COPY)).toBeTruthy();
  });

  it("mounts the neutral signed-out-everywhere notice after logout-all", () => {
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: "/auth",
            state: { signedOutEverywhere: true },
          },
        ]}
      >
        <RequestOtpScreen />
      </MemoryRouter>,
    );
    expect(
      screen.getByText("You have been signed out on all devices."),
    ).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// AUTH-06 client attach leg (17-01): the Google door slot on /auth — the
// fallback anchor is the first interactive element above the "or" divider and
// its click navigates FULL-PAGE to /api/auth/google/start (never apiFetch),
// carrying ?from= ONLY when the shared hardened isSafeReturnPath validates it
// (T-17-01 client attach leg). The screen suite pins the composition; the
// component's GIS lane is stubbed separately in GoogleSignInButton.test.tsx.
// ---------------------------------------------------------------------------

function renderAuthWithState(state: Record<string, unknown>) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: "/auth", state }]}>
      <RequestOtpScreen />
    </MemoryRouter>,
  );
}

// jsdom 30's Location members are [LegacyUnforgeable] own properties
// (non-writable AND non-configurable): vi.spyOn, Object.defineProperty, and
// plain assignment on window.location.assign ALL throw, and window.location
// itself is non-configurable. The working seam is the sandbox-global `window`
// property (populateGlobal defines it configurable): stub a transparent Proxy
// over the real window that intercepts ONLY `location`. Every other access —
// document, getComputedStyle, event plumbing — delegates to the real window,
// so React/Testing Library/userEvent behave identically. Restored by the
// suite's afterEach vi.unstubAllGlobals().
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

describe("Google door (AUTH-06 client attach leg)", () => {
  it("renders the fallback anchor with its accessible name at the reserved slot", () => {
    const { container } = renderAuthWithState({});
    const door = screen.getByRole("button", {
      name: "Continue with Google",
    });
    expect(door.getAttribute("data-slot")).toBe("google-signin-fallback");
    expect(
      container.querySelector('[data-slot="google-signin"]'),
    ).not.toBeNull();
  });

  it("navigates full-page to the start URL carrying ?from= for a validated router-state path", async () => {
    const assignSpy = stubLocationAssign();
    renderAuthWithState({ from: "/chats/room-1" });
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: "Continue with Google" }),
    );
    expect(assignSpy).toHaveBeenCalledTimes(1);
    expect(assignSpy).toHaveBeenCalledWith(
      "/api/auth/google/start?from=%2Fchats%2Froom-1",
    );
  });

  it("fails closed to the bare start URL for backslash and absolute-URL from values", async () => {
    const assignSpy = stubLocationAssign();
    const user = userEvent.setup();
    for (const from of ["/\\evil.com", "https://evil.com"]) {
      assignSpy.mockClear();
      renderAuthWithState({ from });
      await user.click(
        screen.getByRole("button", { name: "Continue with Google" }),
      );
      expect(assignSpy).toHaveBeenCalledTimes(1);
      expect(assignSpy).toHaveBeenCalledWith("/api/auth/google/start");
      cleanup();
    }
  });

  it("places the auth-divider seam between the Google slot and the OTP form", () => {
    const { container } = renderAuthWithState({});
    const slot = container.querySelector('[data-slot="google-signin"]');
    const divider = container.querySelector('[data-slot="auth-divider"]');
    const form = container.querySelector("form");
    expect(slot).not.toBeNull();
    expect(divider).not.toBeNull();
    expect(form).not.toBeNull();
    expect(divider!.textContent).toContain("or");
    // Composition order: Google slot -> divider -> form (D-06; the visible
    // "or" text is the divider's only label — no extra ARIA per the UI-SPEC).
    expect(
      slot!.compareDocumentPosition(divider!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      divider!.compareDocumentPosition(form!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// AUTH-12 (17-01): the ?oauth= landing banner — one neutral Alert above the
// OTP form (D-03), all six codes rendered from the IMPORTED shared copy map
// (a re-typed string turns red), unknown/invalid values render nothing and
// the param is stripped on mount (D-04, fail-quiet), no dismiss control
// (D-05). MemoryRouter entries never reach window.location — the URL is set
// directly via jsdom's history.replaceState before each render (PATTERNS
// test idiom), and the screen's strip effect runs against the real URL.
// ---------------------------------------------------------------------------

describe("?oauth= landing banner (AUTH-12)", () => {
  it.each(OAUTH_LANDING_CODES)(
    "renders the imported verbatim copy for ?oauth=%s in one neutral Alert",
    (code) => {
      window.history.replaceState(null, "", `/auth?oauth=${code}`);
      render(
        <MemoryRouter>
          <RequestOtpScreen />
        </MemoryRouter>,
      );
      // The copy comes from the IMPORTED map — byte-identity by construction.
      expect(screen.getByText(OAUTH_LANDING_COPY[code])).toBeTruthy();
      // The strip (D-04): the param is gone from the real URL after mount,
      // so refresh/back can never resurrect the banner (WR-02 lesson).
      expect(window.location.search.includes("oauth")).toBe(false);
    },
  );

  it("renders NO banner for an unknown code and still strips the param (fail quiet)", () => {
    window.history.replaceState(null, "", "/auth?oauth=nonsense");
    render(
      <MemoryRouter>
        <RequestOtpScreen />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(window.location.search.includes("oauth")).toBe(false);
  });

  it("renders no banner and performs no URL rewrite when no oauth param is present", () => {
    // The sentinel query proves the mount effect did NOT rewrite the URL
    // (a blind replaceState with the remaining querystring would drop it).
    window.history.replaceState(null, "", "/auth?keepme=1");
    render(
      <MemoryRouter>
        <RequestOtpScreen />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(window.location.search).toContain("keepme=1");
    expect(window.location.search.includes("oauth")).toBe(false);
  });

  it("co-exists with the sessionEnded notice as sibling neutral rows (UI-SPEC banner co-existence)", () => {
    window.history.replaceState(null, "", "/auth?oauth=declined");
    render(
      <MemoryRouter
        initialEntries={[{ pathname: "/auth", state: { sessionEnded: true } }]}
      >
        <RequestOtpScreen />
      </MemoryRouter>,
    );
    expect(screen.getByText(OAUTH_LANDING_COPY.declined)).toBeTruthy();
    expect(screen.getByText(SESSION_ENDED_COPY)).toBeTruthy();
  });

  it("mounts no dismiss control inside the landing banner (D-05)", () => {
    window.history.replaceState(null, "", "/auth?oauth=declined");
    render(
      <MemoryRouter>
        <RequestOtpScreen />
      </MemoryRouter>,
    );
    const banner = screen.getByRole("alert");
    expect(banner.querySelectorAll("button")).toHaveLength(0);
    expect(banner.querySelector("a")).toBeNull();
  });
});

describe("CompleteProfileScreen batch dropdown (GATE-02 client proof)", () => {
  it("offers the widened entry-batch option derived from the shared pins", async () => {
    render(
      <MemoryRouter>
        <CompleteProfileScreen />
      </MemoryRouter>,
    );
    const user = userEvent.setup();
    const triggers = () =>
      document.querySelectorAll<HTMLElement>('[data-slot="select-trigger"]');
    await user.click(triggers()[1]!); // the batch Select
    // The option name derives from the shared BATCH_MAX_ENTRY_YEAR import —
    // never a re-typed year literal (D-10).
    expect(
      await screen.findByRole("option", {
        name: batchLabel(BATCH_MAX_ENTRY_YEAR),
      }),
    ).toBeTruthy();
  });

  it("offers exactly the pin-derived closed set — every year from BATCH_MIN_ENTRY_YEAR through BATCH_MAX_ENTRY_YEAR, never one past the ceiling (D-10)", async () => {
    // The MAX-only probe above passes even if BATCH_YEARS were re-typed as a
    // shorter or shifted array ([2024..2027] would still contain the ceiling).
    // Deriving the expected set from BOTH shared pins closes that hole: the
    // dropdown must equal the pins' span — the floor option included, the
    // ceiling+1 option absent.
    render(
      <MemoryRouter>
        <CompleteProfileScreen />
      </MemoryRouter>,
    );
    const user = userEvent.setup();
    const triggers = () =>
      document.querySelectorAll<HTMLElement>('[data-slot="select-trigger"]');
    await user.click(triggers()[1]!); // the batch Select
    const derivedYears = Array.from(
      { length: BATCH_MAX_ENTRY_YEAR - BATCH_MIN_ENTRY_YEAR + 1 },
      (_, i) => BATCH_MIN_ENTRY_YEAR + i,
    );
    for (const year of derivedYears) {
      expect(
        await screen.findByRole("option", { name: batchLabel(year) }),
      ).toBeTruthy();
    }
    expect(
      screen.queryByRole("option", {
        name: batchLabel(BATCH_MAX_ENTRY_YEAR + 1),
      }),
    ).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// AUTH-09 (17-02, D-08): the needs-profile prefill — CompleteProfileScreen
// defaults its display-name field from the session user's stored Google claim
// (nullable-aware: blank when null) and the field stays fully editable via
// plain RHF defaultValues. Hostel/batch defaults stay "" and the
// server-derived profileComplete gate + sessionResponseSchema wire shape are
// untouched — the prefill is the ONLY wire-adjacent delta.
// ---------------------------------------------------------------------------

/** A needs-profile session user (the Google create shape: displayName rides the
 * claims, hostel + batch stay null until this screen collects them). */
const NEEDS_PROFILE_USER = {
  id: "u9",
  email: "student@lnmiit.ac.in",
  displayName: "Deep Link Recipient",
  hostel: null,
  batch: null,
  // D-02 (06-03) session-role widening — same explicit STUDENT default as PROFILE_USER.
  role: "STUDENT" as const,
};

describe("CompleteProfileScreen needs-profile prefill (AUTH-09)", () => {
  it("defaults the display-name field from the session user's displayName and stays editable", async () => {
    useSession.setState({
      status: "needs-profile",
      user: NEEDS_PROFILE_USER,
    });
    render(
      <MemoryRouter>
        <CompleteProfileScreen />
      </MemoryRouter>,
    );
    const input = screen.getByLabelText("Display name") as HTMLInputElement;
    expect(input.value).toBe("Deep Link Recipient");
    // Editable, not readOnly: a plain RHF default the user can replace.
    const user = userEvent.setup();
    await user.clear(input);
    await user.type(input, "Renamed");
    expect(input.value).toBe("Renamed");
  });

  it("defaults the field blank when displayName is null — still editable", async () => {
    useSession.setState({
      status: "needs-profile",
      user: { ...NEEDS_PROFILE_USER, displayName: null },
    });
    render(
      <MemoryRouter>
        <CompleteProfileScreen />
      </MemoryRouter>,
    );
    const input = screen.getByLabelText("Display name") as HTMLInputElement;
    expect(input.value).toBe("");
    const user = userEvent.setup();
    await user.type(input, "Typed Name");
    expect(input.value).toBe("Typed Name");
  });

  it("prefills from the session store alone — zero network requests on mount (D-08 no new wire)", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    useSession.setState({
      status: "needs-profile",
      user: NEEDS_PROFILE_USER,
    });
    render(
      <MemoryRouter>
        <CompleteProfileScreen />
      </MemoryRouter>,
    );
    // The field is populated synchronously from the session claim…
    expect(
      (screen.getByLabelText("Display name") as HTMLInputElement).value,
    ).toBe("Deep Link Recipient");
    // …and nothing was fetched to get it: the needs-profile status exists only
    // after /api/auth/me resolved, so the prefill rides the store — no new
    // wire, no mount-time endpoint call (D-08).
    await act(async () => {});
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// AUTH-13 (17-02): the /auth/profile consume side of the OAuth chain. The
// callback 302 delivers the return path as the ?from= query param — the ONLY
// carrier across the full-page-load boundary (router state cannot cross a
// page load). The screen merges it with the RequireAuth-carried router state:
// state.from keeps precedence, both ride the ONE shared hardened
// isSafeReturnPath, and every unsafe form fails closed to "/". The raw query
// value is never rendered — only navigated-to after validation (T-17-07).
// ---------------------------------------------------------------------------

/**
 * The auth-profile landing harness: the production CompleteProfileScreen on
 * its real route, reached from a URL-style initial entry (a string entry
 * parses its search; an object entry carries search + router state together).
 * Probes at the plausible landing targets make the navigate target assertable.
 */
function renderProfileLanding(
  entry: string | { pathname: string; search?: string; state?: unknown },
) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/auth/profile" element={<CompleteProfileScreen />} />
        <Route path="/chats/room-1" element={<div>room-probe</div>} />
        <Route path="/favorites" element={<div>favorites-probe</div>} />
        <Route path="/" element={<div>home-probe</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

/** Drives the completion form submit: replaces the display-name field content
 * (deterministic whether or not the AUTH-09 prefill populated it) and selects
 * hostel/batch — the two fields the shared form contract still requires. */
async function saveCompletedProfile(
  user: ReturnType<typeof userEvent.setup>,
  name = "Deep Link Recipient",
) {
  expect(await screen.findByText("Set up your profile")).toBeTruthy();
  const input = screen.getByLabelText("Display name") as HTMLInputElement;
  await user.clear(input);
  await user.type(input, name);
  const triggers = () =>
    document.querySelectorAll<HTMLElement>('[data-slot="select-trigger"]');
  await user.click(triggers()[0]!); // hostel
  await user.click(await screen.findByRole("option", { name: "BH1" }));
  await user.click(triggers()[1]!); // batch
  await user.click(
    await screen.findByRole("option", { name: batchLabel(2023) }),
  );
  await user.click(screen.getByRole("button", { name: "Save & continue" }));
}

describe("CompleteProfileScreen ?from= consume (AUTH-13)", () => {
  beforeEach(() => {
    useSession.setState({
      status: "needs-profile",
      user: NEEDS_PROFILE_USER,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        if (path === "/api/users/me" && method === "PUT") {
          // PROFILED_PAYLOAD (the chain section below) — profileComplete true,
          // so the save flips the store to authenticated and navigates.
          return jsonRes(PROFILED_PAYLOAD);
        }
        return jsonRes({}, 404);
      }),
    );
  });

  it("carries the OAuth ?from= query through the validated consume to the deep link (no router state)", async () => {
    renderProfileLanding("/auth/profile?from=/chats/room-1");
    const user = userEvent.setup();
    await saveCompletedProfile(user);
    // The save flips the store — a scalar waitFor target (the store status is
    // a plain string, no DOM in play). The landing assertion deliberately
    // stays OUTSIDE waitFor: RTL waitFor rewrites its timeout error through
    // getElementError, embedding a prettyDOM dump that breaks TAP RED-evidence
    // parseability (16-02 scalar-first lesson). act flushes the navigation
    // render that the store flip scheduled.
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
    await act(async () => {});
    expect(screen.queryByText("room-probe")).not.toBeNull();
  });

  it("keeps router-state from precedence — state.from wins over the ?from= query", async () => {
    renderProfileLanding({
      pathname: "/auth/profile",
      search: "?from=/chats/room-1",
      state: { from: "/favorites" },
    });
    const user = userEvent.setup();
    await saveCompletedProfile(user);
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
    await act(async () => {});
    expect(screen.queryByText("favorites-probe")).not.toBeNull();
    expect(screen.queryByText("room-probe")).toBeNull();
  });

  it("fails closed to / for the backslash bypass vector in the query (?from=/\\evil.com)", async () => {
    renderProfileLanding("/auth/profile?from=/\\evil.com");
    const user = userEvent.setup();
    await saveCompletedProfile(user);
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
    await act(async () => {});
    expect(screen.queryByText("home-probe")).not.toBeNull();
    expect(screen.queryByText("room-probe")).toBeNull();
  });

  it("never renders the raw ?from= value — the field keeps the session prefill while the carrier waits for the save (T-17-07)", () => {
    // A VALIDATED carrier is the sharper reflection probe: even a value good
    // enough to navigate with after the save must stay out of the DOM —
    // validated-then-navigated, never rendered (T-17-07). The navigation-target
    // consume tests above replace the field content before landing, and the
    // prefill describe renders WITHOUT a ?from= query, so a query-derived
    // prefill/reflection regression would sail through every other pin green.
    renderProfileLanding("/auth/profile?from=/favorites");
    // Not reflected as DOM text anywhere (textContent excludes input values,
    // making the field check below the complement of this one).
    expect(document.body.textContent).not.toContain("/favorites");
    // Not reflected into the form: the display-name field defaults from the
    // SESSION user's stored claim, never from the attacker-controllable query.
    const input = screen.getByLabelText("Display name") as HTMLInputElement;
    expect(input.value).toBe("Deep Link Recipient");
  });
});

// ---------------------------------------------------------------------------
// 05-04 S9: the from-carry return path (D-15 email deep-link payoff). RequireAuth's
// anonymous branch carries the requested path to /auth; the auth screens' success
// handlers return there after sign-in — but only for VALIDATED same-origin paths
// (T-05-10 open-redirect gate). Every existing flow leaves from unset and keeps
// today's targets byte-identically.
// ---------------------------------------------------------------------------

/** Renders the carried router state as text so a redirect's payload is assertable. */
function FromProbe({ fallback }: { fallback?: string }) {
  const location = useLocation();
  const from = (location.state as { from?: unknown } | null)?.from;
  return (
    <div>from={from === undefined ? (fallback ?? "none") : String(from)}</div>
  );
}

describe("isSafeReturnPath (S9/T-05-10 open-redirect gate)", () => {
  it("accepts same-origin absolute paths only", () => {
    expect(isSafeReturnPath("/chats/room-1")).toBe(true);
    expect(isSafeReturnPath("/")).toBe(true);
    expect(isSafeReturnPath("/favorites?x=1")).toBe(true);
    // Protocol-relative (//"host") — an off-origin redirect in disguise.
    expect(isSafeReturnPath("//evil.com")).toBe(false);
    // Absolute URLs never pass — never an off-origin bounce after sign-in.
    expect(isSafeReturnPath("https://evil.com/x")).toBe(false);
    expect(isSafeReturnPath("HTTP://evil.com")).toBe(false);
    // A bare relative segment is not a root-anchored path.
    expect(isSafeReturnPath("chats/room-1")).toBe(false);
    // Non-strings fail closed.
    expect(isSafeReturnPath(42)).toBe(false);
    expect(isSafeReturnPath(null)).toBe(false);
    expect(isSafeReturnPath(undefined)).toBe(false);
    expect(isSafeReturnPath({ path: "/" })).toBe(false);
  });

  it("rejects the backslash WHATWG bypass, backslash-anchored forms, and control characters (the hardened shared validator — AUTH-13 consolidation)", () => {
    // The WHATWG bypass the retired client-local validator accepted: a server
    // 302 Location normalizes the backslash to a slash, so "/\evil.com"
    // redirects off-origin (Pitfall 2 / 16-02 D-02). The shared validator's
    // second-character rule rejects it.
    expect(isSafeReturnPath("/\\evil.com")).toBe(false);
    expect(isSafeReturnPath("/\\evil.com/x")).toBe(false);
    // Backslash-ANCHORED forms (backslash immediately after the leading
    // slash) fail closed with it. A MID-path backslash stays legal — the
    // WHATWG parser normalizes it to a slash yielding a same-origin path
    // ("/a\b" → "/a/b"), so rejecting it would break real return paths; the
    // bypass exists only in the anchored position.
    expect(isSafeReturnPath("/\\a")).toBe(false);
    // Control characters (charCode < 32 or exactly 127) fail closed — no
    // CRLF/header smuggling, no silently truncated Location values.
    expect(isSafeReturnPath("\n")).toBe(false);
    expect(isSafeReturnPath("\u0000")).toBe(false);
    expect(isSafeReturnPath("\u007f")).toBe(false);
    expect(isSafeReturnPath("/chats\nroom-1")).toBe(false);
  });
});

describe("RequireAuth from-carry (S9)", () => {
  it("anonymous branch navigates to /auth carrying the requested path in state.from", () => {
    useSession.setState({ status: "anonymous", user: null });
    render(
      <MemoryRouter initialEntries={["/chats/room-1"]}>
        <Routes>
          <Route
            path="/chats/:roomId"
            element={
              <RequireAuth>
                <div>room</div>
              </RequireAuth>
            }
          />
          <Route path="/auth" element={<FromProbe />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText("from=/chats/room-1")).toBeTruthy();
  });

  it("needs-profile branch carries NO from (unchanged — the complete-profile flow keeps today's targets)", () => {
    useSession.setState({ status: "needs-profile", user: null });
    render(
      <MemoryRouter initialEntries={["/chats/room-1"]}>
        <Routes>
          <Route
            path="/chats/:roomId"
            element={
              <RequireAuth>
                <div>room</div>
              </RequireAuth>
            }
          />
          <Route path="/auth/profile" element={<FromProbe />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText("from=none")).toBeTruthy();
  });
});

describe("VerifyOtpScreen S9 return path", () => {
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

  function renderVerify(state: Record<string, unknown>) {
    return render(
      <MemoryRouter initialEntries={[{ pathname: "/auth/verify", state }]}>
        <Routes>
          <Route path="/auth/verify" element={<VerifyOtpScreen />} />
          <Route path="/chats/room-1" element={<div>room-probe</div>} />
          <Route path="/auth/profile" element={<div>profile-probe</div>} />
          <Route path="/" element={<div>home-probe</div>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  async function submitOtp(payload: unknown) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes(payload)),
    );
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox"), "123456");
    await user.click(screen.getByRole("button", { name: "Verify & continue" }));
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
  }

  it("returns to the validated state.from path after an authenticated verify", async () => {
    renderVerify({
      email: "student@lnmiit.ac.in",
      from: "/chats/room-1",
    });
    await submitOtp(AUTHED_PAYLOAD);
    expect(await screen.findByText("room-probe")).toBeTruthy();
  });

  it("falls back to / when from is an absolute URL (T-05-10 — never an off-origin bounce)", async () => {
    renderVerify({
      email: "student@lnmiit.ac.in",
      from: "https://evil.com/grab",
    });
    await submitOtp(AUTHED_PAYLOAD);
    expect(await screen.findByText("home-probe")).toBeTruthy();
  });

  it("falls back to / when from is protocol-relative (T-05-10)", async () => {
    renderVerify({
      email: "student@lnmiit.ac.in",
      from: "//evil.com/grab",
    });
    await submitOtp(AUTHED_PAYLOAD);
    expect(await screen.findByText("home-probe")).toBeTruthy();
  });

  it("keeps the needs-profile target /auth/profile byte-identically (from ignored on that branch)", async () => {
    renderVerify({
      email: "student@lnmiit.ac.in",
      from: "/chats/room-1",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonRes(SESSION_PAYLOAD)),
    );
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox"), "123456");
    await user.click(screen.getByRole("button", { name: "Verify & continue" }));
    await waitFor(() =>
      expect(useSession.getState().status).toBe("needs-profile"),
    );
    expect(await screen.findByText("profile-probe")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// 05-09: the REAL auth chain carries from — WR-01/gap-3 closure. The 05-04 S9
// suites above inject router state directly into VerifyOtpScreen (fixture-only
// reliance); the production chain dropped `from` at both hops and those passing
// tests never saw it. These cases render the production screens IN SEQUENCE
// through mocked fetch — request → verify → (needs-profile) → profile
// completion → the deep-linked room — so a regression at either hop fails here.
// ---------------------------------------------------------------------------

/** The profileComplete-true session the PUT /api/users/me stub answers with. */
const PROFILED_PAYLOAD = {
  user: {
    id: "u1",
    email: "student@lnmiit.ac.in",
    displayName: "Deep Link Recipient",
    hostel: "BH1",
    batch: 2023,
  },
  profileComplete: true,
};

/**
 * The chain harness: the production screens on their real routes, reached from
 * /auth carrying `from` in router state exactly as RequireAuth delivers it
 * (RequireAuth anonymous branch → /auth). Probes at /chats/room-1 and / make
 * the landing target assertable.
 */
function renderChain(initialState: Record<string, unknown>) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: "/auth", state: initialState }]}>
      <Routes>
        <Route path="/auth" element={<RequestOtpScreen />} />
        <Route path="/auth/verify" element={<VerifyOtpScreen />} />
        <Route path="/auth/profile" element={<CompleteProfileScreen />} />
        <Route path="/chats/room-1" element={<div>room-probe</div>} />
        <Route path="/" element={<div>home-probe</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

/** One fetch stub routed by path+method across the whole chain. */
function stubChainFetch(verifyPayload: unknown) {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (path === "/api/auth/request-otp" && method === "POST") {
        return jsonRes({ message: "Code sent to your inbox." });
      }
      if (path === "/api/auth/verify-otp" && method === "POST") {
        return jsonRes(verifyPayload);
      }
      if (path === "/api/users/me" && method === "PUT") {
        return jsonRes(PROFILED_PAYLOAD);
      }
      return jsonRes({}, 404);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** Drives the request screen through the REAL verify hop. */
async function requestCodeAndReachVerify(
  user: ReturnType<typeof userEvent.setup>,
) {
  await user.type(
    screen.getByLabelText("Campus email"),
    "student@lnmiit.ac.in",
  );
  await user.click(screen.getByRole("button", { name: "Send code" }));
  // The verify screen rendered through the real navigation (no shortcut mount):
  // its heading is up BEFORE the OTP step is driven.
  expect(await screen.findByText("Verify your email")).toBeTruthy();
}

/** Fills the profile completion form through the base-ui Selects and saves. */
async function completeProfile(user: ReturnType<typeof userEvent.setup>) {
  expect(await screen.findByText("Set up your profile")).toBeTruthy();
  await user.type(screen.getByLabelText("Display name"), "Deep Link Recipient");
  const triggers = () =>
    document.querySelectorAll<HTMLElement>('[data-slot="select-trigger"]');
  await user.click(triggers()[0]!); // hostel
  await user.click(await screen.findByRole("option", { name: "BH1" }));
  await user.click(triggers()[1]!); // batch
  await user.click(
    await screen.findByRole("option", { name: batchLabel(2023) }),
  );
  await user.click(screen.getByRole("button", { name: "Save & continue" }));
}

describe("the real auth chain carries from — WR-01/gap-3 closure", () => {
  it("needs-profile chain: request → verify → profile completion lands in the deep-linked room", async () => {
    useSession.setState({ status: "anonymous", user: null });
    const fetchMock = stubChainFetch(SESSION_PAYLOAD);
    renderChain({ from: "/chats/room-1" });
    const user = userEvent.setup();

    await requestCodeAndReachVerify(user);
    await user.type(screen.getByRole("textbox"), "123456");
    await user.click(screen.getByRole("button", { name: "Verify & continue" }));
    await completeProfile(user);

    // `from` survived BOTH hops through the real rendered screens.
    expect(await screen.findByText("room-probe")).toBeTruthy();
    // The profile save was the last session-changing call.
    expect(
      String(fetchMock.mock.calls[fetchMock.mock.calls.length - 1]?.[0]),
    ).toBe("/api/users/me");
    expect(useSession.getState().status).toBe("authenticated");
  });

  it("authenticated chain: verify short-circuits to the room without the profile screen ever mounting", async () => {
    useSession.setState({ status: "anonymous", user: null });
    stubChainFetch(PROFILED_PAYLOAD);
    renderChain({ from: "/chats/room-1" });
    const user = userEvent.setup();

    await requestCodeAndReachVerify(user);
    await user.type(screen.getByRole("textbox"), "123456");
    await user.click(screen.getByRole("button", { name: "Verify & continue" }));

    expect(await screen.findByText("room-probe")).toBeTruthy();
    expect(screen.queryByText("Set up your profile")).toBeNull();
  });

  it("unsafe-from chain: the forwarded absolute URL is rejected at the consumer — lands on home, never off-origin (T-05-10)", async () => {
    useSession.setState({ status: "anonymous", user: null });
    stubChainFetch(SESSION_PAYLOAD);
    renderChain({ from: "https://evil.com/grab" });
    const user = userEvent.setup();

    await requestCodeAndReachVerify(user);
    await user.type(screen.getByRole("textbox"), "123456");
    await user.click(screen.getByRole("button", { name: "Verify & continue" }));
    await completeProfile(user);

    // The junk is forwarded opaquely but rejected by isSafeReturnPath at the
    // consuming handler — the fallback target holds, never an off-origin bounce.
    expect(await screen.findByText("home-probe")).toBeTruthy();
    expect(screen.queryByText("room-probe")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// AUTH-13 (17-02): the Google-door OAuth chain — from-survival across every
// hop with bypasses failing closed at every consumer (roadmap criterion 4).
// The attach leg re-pins 17-01's client attach gate into the chain context;
// the consume/precedence/bypass/flat legs exercise the /auth/profile landing
// the callback 302 delivers (?from= is the only carrier across the
// full-page-load boundary — the server emit leg is pinned server-side in
// google.auth.service.test.ts). Every assertion names its consumer (attach vs
// consume) so a future regression points at the failing hop. The S9 OTP-chain
// describes above stay byte-identical.
// ---------------------------------------------------------------------------

/**
 * The Google-door chain harness: the production screens on their real routes,
 * reached from a URL-style initial entry (the OAuth chain's carriers are the
 * ?from= search param and router state — both expressible in MemoryRouter
 * entries). Probes at every plausible landing target make the navigate target
 * assertable per hop.
 */
function renderGoogleChain(
  entry: string | { pathname: string; search?: string; state?: unknown },
) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/auth" element={<RequestOtpScreen />} />
        <Route path="/auth/profile" element={<CompleteProfileScreen />} />
        <Route path="/chats/room-1" element={<div>room-probe</div>} />
        <Route path="/favorites" element={<div>favorites-probe</div>} />
        <Route path="/" element={<div>home-probe</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

/** The save stub the consume legs answer with (profileComplete true — the
 * profile save flips the store to authenticated and fires the navigate). */
function stubProfileSaveFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (path === "/api/users/me" && method === "PUT") {
        return jsonRes(PROFILED_PAYLOAD);
      }
      return jsonRes({}, 404);
    }),
  );
}

describe("the Google-door OAuth chain carries from — AUTH-13 (roadmap criterion 4)", () => {
  it("attach leg: the door click's full-page start navigation carries the validated ?from= (the 17-01 attach gate, re-pinned into the chain context)", async () => {
    useSession.setState({ status: "anonymous", user: null });
    const assignSpy = stubLocationAssign();
    renderGoogleChain({ pathname: "/auth", state: { from: "/chats/room-1" } });
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: "Continue with Google" }),
    );
    expect(assignSpy).toHaveBeenCalledTimes(1);
    // THE ATTACH CONSUMER: GoogleSignInButton's click handler — the validated
    // router-state from rides the start URL encoded.
    expect(assignSpy).toHaveBeenCalledWith(
      "/api/auth/google/start?from=%2Fchats%2Froom-1",
    );
  });

  it("attach leg: bypass vectors fail closed to the bare start URL (the backslash bypass, a backslash-anchored form, and a control-char form)", async () => {
    useSession.setState({ status: "anonymous", user: null });
    const assignSpy = stubLocationAssign();
    const user = userEvent.setup();
    for (const from of ["/\\evil.com", "/\\a", "/chats\nroom-1"]) {
      assignSpy.mockClear();
      cleanup();
      renderGoogleChain({ pathname: "/auth", state: { from } });
      await user.click(
        screen.getByRole("button", { name: "Continue with Google" }),
      );
      // THE ATTACH CONSUMER: bare — the attach gate rejected the vector.
      expect(assignSpy).toHaveBeenCalledTimes(1);
      expect(assignSpy).toHaveBeenCalledWith("/api/auth/google/start");
    }
    cleanup();
  });

  it("consume leg: the ?from= carrier the callback 302 lands survives the complete-profile save to the deep link", async () => {
    useSession.setState({
      status: "needs-profile",
      user: NEEDS_PROFILE_USER,
    });
    stubProfileSaveFetch();
    renderGoogleChain("/auth/profile?from=/chats/room-1");
    const user = userEvent.setup();
    await saveCompletedProfile(user);
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
    await act(async () => {});
    // THE CONSUME CONSUMER: CompleteProfileScreen's validated navigate — the
    // validated carrier landed the user at their deep link.
    expect(screen.queryByText("room-probe")).not.toBeNull();
    expect(screen.queryByText("home-probe")).toBeNull();
  });

  it("precedence leg: router state from=/favorites wins over the ?from=/chats/room-1 query (state.from is the OTP hop's carrier)", async () => {
    useSession.setState({
      status: "needs-profile",
      user: NEEDS_PROFILE_USER,
    });
    stubProfileSaveFetch();
    renderGoogleChain({
      pathname: "/auth/profile",
      search: "?from=/chats/room-1",
      state: { from: "/favorites" },
    });
    const user = userEvent.setup();
    await saveCompletedProfile(user);
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
    await act(async () => {});
    // THE CONSUME CONSUMER: state.from keeps precedence over the query param.
    expect(screen.queryByText("favorites-probe")).not.toBeNull();
    expect(screen.queryByText("room-probe")).toBeNull();
  });

  it("bypass leg: every extended vector fails closed at the consume consumer — the backslash bypass, a backslash-anchored form, and control-char forms land home", async () => {
    const user = userEvent.setup();
    for (const raw of ["/\\evil.com", "/\\a", "\n", "\u0000", "\u007f"]) {
      useSession.setState({
        status: "needs-profile",
        user: NEEDS_PROFILE_USER,
      });
      stubProfileSaveFetch();
      renderGoogleChain(`/auth/profile?from=${encodeURIComponent(raw)}`);
      await saveCompletedProfile(user);
      await waitFor(() =>
        expect(useSession.getState().status).toBe("authenticated"),
      );
      await act(async () => {});
      // THE CONSUME CONSUMER: every vector fails closed to "/".
      expect(screen.queryByText("home-probe")).not.toBeNull();
      expect(screen.queryByText("room-probe")).toBeNull();
      cleanup();
    }
  });

  it("flat consumer leg: /auth/profile with neither carrier lands / after save (today's behavior preserved)", async () => {
    useSession.setState({
      status: "needs-profile",
      user: NEEDS_PROFILE_USER,
    });
    stubProfileSaveFetch();
    renderGoogleChain("/auth/profile");
    const user = userEvent.setup();
    await saveCompletedProfile(user);
    await waitFor(() =>
      expect(useSession.getState().status).toBe("authenticated"),
    );
    await act(async () => {});
    // THE CONSUME CONSUMER: no carrier → the "/" fallback holds.
    expect(screen.queryByText("home-probe")).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// UI-13 restyle re-voices (18-06 — the auth wave's wrap-only commit): the five
// CardTitles ride the display rung (font-heading text-[28px] leading-[1.2]
// font-semibold — copy byte-identical on all five), every auth CardDescription
// adds text-base (the body-prose rung over the primitive's muted default), the
// VerifyOtp "Change email" link retires the accent ink for text-foreground
// (the P9 body-links rule closes its last violation), and the ProfileScreen
// Verified badge joins the stamp signature with the P10 seller-card ink. The
// byte-locked P17 contract (door slot, fallback anchor, divider, banner
// machinery, --g-* tokens, Card max-w-sm p-6 geometry) is pinned by the
// describes ABOVE and receives zero diff here.
// ---------------------------------------------------------------------------

/** The display-rung class set every re-voiced CardTitle must carry. */
const DISPLAY_RUNG_CLASSES = [
  "font-heading",
  "text-[28px]",
  "leading-[1.2]",
  "font-semibold",
] as const;

describe("auth restyle re-voices (UI-13, 18-06)", () => {
  it("RequestOtp: title rides the display rung; description adds the body-prose size", () => {
    renderAuthWithState({});
    const title = document.querySelector('[data-slot="card-title"]');
    expect(title?.textContent).toBe("Sign in to LNMIIT Marketplace");
    for (const cls of DISPLAY_RUNG_CLASSES) {
      expect(title?.className).toContain(cls);
    }
    // The old 24px heading rung is retired.
    expect(title?.className).not.toContain("text-2xl");
    const description = document.querySelector(
      '[data-slot="card-description"]',
    );
    expect(description?.textContent).toBe(
      "Use your campus email — we'll send a 6-digit code.",
    );
    expect(description?.className).toContain("text-base");
    expect(description?.className).toContain("text-muted-foreground");
  });

  it("VerifyOtp: title + description re-voice; the Change-email link retires the accent ink (P9 body-links closure)", () => {
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: "/auth/verify",
            state: { email: "student@lnmiit.ac.in" },
          },
        ]}
      >
        <VerifyOtpScreen />
      </MemoryRouter>,
    );
    const title = document.querySelector('[data-slot="card-title"]');
    expect(title?.textContent).toBe("Verify your email");
    for (const cls of DISPLAY_RUNG_CLASSES) {
      expect(title?.className).toContain(cls);
    }
    expect(title?.className).not.toContain("text-2xl");
    const description = document.querySelector(
      '[data-slot="card-description"]',
    );
    expect(description?.className).toContain("text-base");
    // The link ink re-pin: text-foreground, underline kept — text-primary gone.
    const link = screen.getByText("Change email");
    expect(link.className).toContain("text-foreground");
    expect(link.className).not.toContain("text-primary");
    expect(link.className).toContain("underline");
    expect(link.className).toContain("underline-offset-4");
  });

  it("CompleteProfile: title + description re-voice (prefill untouched — D-17)", () => {
    useSession.setState({
      status: "needs-profile",
      user: NEEDS_PROFILE_USER,
    });
    render(
      <MemoryRouter>
        <CompleteProfileScreen />
      </MemoryRouter>,
    );
    const title = document.querySelector('[data-slot="card-title"]');
    expect(title?.textContent).toBe("Set up your profile");
    for (const cls of DISPLAY_RUNG_CLASSES) {
      expect(title?.className).toContain(cls);
    }
    expect(title?.className).not.toContain("text-2xl");
    const description = document.querySelector(
      '[data-slot="card-description"]',
    );
    expect(description?.className).toContain("text-base");
  });

  it("Profile read card: title re-voice, the avatar joins the secondary idiom, the name heading gains font-heading, the Verified badge joins the stamp signature", () => {
    useSession.setState({ status: "authenticated", user: PROFILE_USER });
    const { container } = renderProfile();
    const title = document.querySelector('[data-slot="card-title"]');
    expect(title?.textContent).toBe("Your profile");
    for (const cls of DISPLAY_RUNG_CLASSES) {
      expect(title?.className).toContain(cls);
    }
    expect(title?.className).not.toContain("text-2xl");
    // The avatar joins the tree-wide idiom — the accent tint retired
    // (size-12 rounded-full and the text scale kept).
    const avatar = container.querySelector("div[aria-hidden='true']");
    for (const cls of [
      "size-12",
      "rounded-full",
      "bg-secondary",
      "text-secondary-foreground",
      "text-sm",
      "font-semibold",
    ]) {
      expect(avatar?.className).toContain(cls);
    }
    expect(avatar?.className).not.toContain("bg-primary/10");
    // The name h2 gains font-heading on its existing scale.
    const nameHeading = container.querySelector("h2");
    expect(nameHeading?.textContent).toBe("Test Student");
    for (const cls of [
      "font-heading",
      "truncate",
      "text-xl",
      "font-semibold",
    ]) {
      expect(nameHeading?.className).toContain(cls);
    }
    // The Verified badge joins the stamp signature (the P10 seller-card
    // treatment): the stamp geometry rides the primary ink with the glow kept.
    const verified = Array.from(
      container.querySelectorAll('[data-slot="badge"]'),
    ).find((b) => b.textContent === "Verified");
    expect(verified).toBeTruthy();
    for (const cls of [
      "badge-verified-glow",
      "text-primary",
      "rounded-xs",
      "border-current",
    ]) {
      expect(verified?.className).toContain(cls);
    }
    // The hostel/batch badges stay outline chips (never stamps).
    const hostelBadge = Array.from(
      container.querySelectorAll('[data-slot="badge"]'),
    ).find((b) => b.textContent === "BH1");
    expect(hostelBadge?.className).toContain("border-border");
    expect(hostelBadge?.className).not.toContain("border-current");
  });

  it("Profile edit card: title + description re-voice via the same in-place swap (the shared controls and prefill untouched — D-17)", async () => {
    useSession.setState({ status: "authenticated", user: PROFILE_USER });
    const user = userEvent.setup();
    renderProfile();
    await user.click(screen.getByRole("button", { name: "Edit profile" }));
    const title = document.querySelector('[data-slot="card-title"]');
    expect(title?.textContent).toBe("Edit your profile");
    for (const cls of DISPLAY_RUNG_CLASSES) {
      expect(title?.className).toContain(cls);
    }
    expect(title?.className).not.toContain("text-2xl");
    const description = document.querySelector(
      '[data-slot="card-description"]',
    );
    expect(description?.className).toContain("text-base");
  });
});

// ---------------------------------------------------------------------------
// 19-04 STATES-05: the auth-gate illustration mounts on RequestOtpScreen's
// Card as the FIRST element inside CardHeader with its own mb-4 h-24 w-auto
// classes — above the byte-locked CardTitle. The illustration is aria-hidden
// decoration that adds no words; the Google door stays the FIRST INTERACTIVE
// element. The ?oauth= banner machinery, divider, door slot, --g-* tokens and
// every auth copy string in the describes ABOVE are byte-identical — these
// cases are purely additive (zero assertions deleted).
// ---------------------------------------------------------------------------

describe("auth-gate illustration (19-04 STATES-05)", () => {
  it("renders the campus-tag illustration as the first CardHeader element above the byte-locked title", () => {
    const { container } = renderAuthWithState({});
    const header = container.querySelector('[data-slot="card-header"]');
    expect(header).not.toBeNull();
    const svg = header!.querySelector("svg");
    expect(svg).not.toBeNull();
    // The decoration contract: aria-hidden, the mount spacing + render height
    // riding the component's own className (the mount site adds nothing).
    expect(svg!.getAttribute("aria-hidden")).toBe("true");
    const className = svg!.getAttribute("class") ?? "";
    expect(className).toContain("mb-4");
    expect(className).toContain("h-24");
    expect(className).toContain("w-auto");
    // Above the byte-locked title: the illustration precedes it in DOM order.
    const title = container.querySelector('[data-slot="card-title"]');
    expect(title?.textContent).toBe("Sign in to LNMIIT Marketplace");
    expect(
      svg!.compareDocumentPosition(title!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("keeps the card geometry byte-locked and the Google door as the first interactive element", () => {
    const { container } = renderAuthWithState({});
    // Card max-w-sm p-6: the illustration grows the card in HEIGHT only —
    // WIDTH may not.
    const card = container.querySelector('[data-slot="card"]');
    expect(card?.className).toContain("max-w-sm");
    expect(card?.className).toContain("p-6");
    // The first interactive element inside the card is still the Google
    // fallback anchor (aria-hidden decoration owns no interactivity).
    const firstInteractive = card!.querySelector("button, a, input");
    expect(firstInteractive?.getAttribute("data-slot")).toBe(
      "google-signin-fallback",
    );
  });
});

// 20-02 Task 1 (MOTION-02): the log-out confirm pair carries the locked
// enter/exit recipe. jsdom performs no layout — the class list IS the contract.
// Additive pin; zero existing assertions touched.
describe("ProfileScreen — MOTION-02 log-out dialog choreography (20-02)", () => {
  it("the log-out pair carries the locked enter/exit recipe", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) =>
      jsonRes({ message: "Logged out everywhere." }),
    );
    vi.stubGlobal("fetch", fetchMock);
    useSession.setState({ status: "authenticated", user: PROFILE_USER });
    const user = userEvent.setup();
    renderProfile();
    await user.click(
      screen.getByRole("button", { name: "Log out everywhere" }),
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

// 20-03 Task 2 (MOTION-04, TDD RED→GREEN): the verify button carries
// aria-busy while the verify call is in flight and omits it at rest. Additive
// case; zero existing assertions touched.
describe("VerifyOtpScreen — MOTION-04 aria-busy mint (20-03)", () => {
  it("the verify button carries aria-busy while verifying and omits it at rest", async () => {
    const fetchMock = vi.fn(
      () => new Promise<Response>(() => {}), // never resolves — busy while asserting
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: "/auth/verify",
            state: { email: "student@lnmiit.ac.in" },
          },
        ]}
      >
        <VerifyOtpScreen />
      </MemoryRouter>,
    );
    const verifyAtRest = screen.getByRole("button", {
      name: "Verify & continue",
    }) as HTMLButtonElement;
    expect(verifyAtRest.hasAttribute("aria-busy")).toBe(false);
    const otpInput = screen.getByRole("textbox");
    await user.type(otpInput, "123456");
    await user.click(verifyAtRest);
    const busy = screen.getByRole("button", { name: "Verifying…" });
    expect(busy.getAttribute("aria-busy")).toBe("true");
  });
});

// 20-REVIEW WR-03 fix (MOTION-04 placement): the log-out mutation fires from
// the dialog's CONFIRM button — the pending affordance (spinner + aria-busy)
// lives THERE, while the dialog-opener behind the backdrop carries no aria-busy
// (opening a dialog is not in-flight work). Additive case.
describe("ProfileScreen — MOTION-04 log-out confirm aria-busy (review fix)", () => {
  it("the confirm carries the affordance while signing out; the opener carries no aria-busy", async () => {
    const fetchMock = vi.fn(
      () => new Promise<Response>(() => {}), // never resolves — busy while asserting
    );
    vi.stubGlobal("fetch", fetchMock);
    useSession.setState({ status: "authenticated", user: PROFILE_USER });
    const user = userEvent.setup();
    renderProfile();
    const opener = screen.getByRole("button", { name: "Log out everywhere" });
    // The opener opens the dialog — it is NOT in-flight work; no aria-busy.
    expect(opener.hasAttribute("aria-busy")).toBe(false);
    await user.click(opener);
    const confirm = within(screen.getByRole("dialog")).getByRole("button", {
      name: "Log out everywhere",
    });
    expect(confirm.hasAttribute("aria-busy")).toBe(false); // at rest (dialog open)
    await user.click(confirm);
    const busy = within(screen.getByRole("dialog")).getByRole("button", {
      name: "Log out everywhere",
    });
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(busy.querySelector("svg.animate-spin")).not.toBeNull();
  });
});
