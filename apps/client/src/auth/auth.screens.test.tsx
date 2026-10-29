import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import {
  beforeAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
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
    expect(
      await screen.findByText(
        "Use your @lnmiit.ac.in email — the marketplace is campus-only.",
      ),
    ).toBeTruthy();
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
