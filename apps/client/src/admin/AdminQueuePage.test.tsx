import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminQueuePage } from "./AdminQueuePage";
import { useSession } from "../stores/session";
import { SESSION_USER } from "../test/listings-ui";

// AdminQueuePage suite (06-05 Task 2, SAFE-02 client half): the S-admin
// contract, checkable — row anatomy (LISTING thumb/title/price, USER initials),
// reason badge + detail + reporter byline, OPEN action rows with the Ban
// suppression rule, resolved badges + audit bylines, the gone-target
// degradation, skeletons, empty, and the 403/error slot; both confirm dialogs'
// exact copy with server-truth invalidations (no optimistic row flip), and
// dialog-less dismiss. Transport seam: apiFetch rides the stubbed global fetch
// (the sibling suites' convention — one path+method responder per case). The
// page mounts inside a real QueryClientProvider; the viewer session is a
// STUDENT-member id ("u1") so the self-ban suppression has a real viewer id.

function jsonRes(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const FORBIDDEN_BODY = {
  error: { code: "FORBIDDEN", message: "Admin access required." },
};

const LISTING_ROW = {
  id: "report-1",
  targetType: "LISTING",
  targetId: "listing-1",
  reason: "SCAM_FRAUD",
  detail: "Seller asked for UPI upfront.",
  status: "OPEN",
  createdAt: "2026-11-05T10:00:00.000Z",
  resolvedAt: null,
  reporterName: "Reporter Rita",
  listing: {
    slug: "hero-sprint-pro-ab12cd34",
    title: "Hero Sprint pro cycle",
    price: 150000,
    coverPublicId: null,
    live: true,
    sellerId: "seller-1",
  },
  user: null,
  resolution: null,
};

const USER_ROW = {
  id: "report-2",
  targetType: "USER",
  targetId: "user-9",
  reason: "HARASSMENT",
  detail: null,
  status: "OPEN",
  createdAt: "2026-11-05T09:00:00.000Z",
  resolvedAt: null,
  reporterName: null, // deleted account — the "Student" fallback
  listing: null,
  user: { displayName: "Bad Actor", role: "STUDENT" },
  resolution: null,
};

const RESOLVED_ROW = {
  id: "report-3",
  targetType: "LISTING",
  targetId: "listing-2",
  reason: "SPAM",
  detail: null,
  status: "ACTIONED",
  createdAt: "2026-11-04T10:00:00.000Z",
  resolvedAt: "2026-11-04T12:00:00.000Z",
  reporterName: "Reporter Rita",
  listing: {
    slug: "spam-item-cc22dd33",
    title: "Spam item",
    price: 100,
    coverPublicId: "listings/spam-cover",
    live: false,
    sellerId: "seller-2",
  },
  user: null,
  resolution: {
    action: "TAKEDOWN",
    adminName: "Admin Ava",
    createdAt: "2026-11-04T12:00:00.000Z",
  },
};

/** Stub fetch for the queue read and the three action POSTs. `queue` is
 * either a row array (fresh 200 JSON per call) or a factory producing a fresh
 * Response per call — a single Response instance's body is consumed by the
 * first read, so "Try again" refetches need a new one each time. */
function stubQueue(
  queue: unknown[] | (() => Response | Promise<Response>),
  onPost?: (path: string) => Response | Promise<Response>,
) {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === "/api/admin/reports" && init?.method === undefined) {
        if (Array.isArray(queue)) return jsonRes(queue);
        return queue();
      }
      if (init?.method === "POST" && onPost) {
        return await onPost(path);
      }
      if (init?.method === "POST") return jsonRes({ ok: true });
      return jsonRes(FORBIDDEN_BODY, 404);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function mountQueue(fetchMock: ReturnType<typeof vi.fn>) {
  useSession.setState({ status: "authenticated", user: SESSION_USER });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      {/* MemoryRouter: live LISTING titles render whole-card Links. */}
      <MemoryRouter>
        <AdminQueuePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { fetchMock, queryClient };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.setState({ status: "loading", user: null });
});

describe("AdminQueuePage — row anatomy (S-admin)", () => {
  it("renders row-shaped skeletons on first load — never a spinner-only page, never the empty state", async () => {
    let release!: (res: Response) => void;
    const deferred = new Promise<Response>((resolve) => {
      release = resolve;
    });
    mountQueue(stubQueue(() => deferred));
    // The heading rides the page; the skeletons fill the list positions.
    expect(screen.getByRole("heading", { name: "Moderation" })).toBeTruthy();
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBe(
      15, // 5 rows x (square + two text bars)
    );
    expect(screen.queryByText("No open reports")).toBeNull();
    release(jsonRes([]));
  });

  it("renders a LISTING OPEN row: thumb, truncated title, price, reason badge, detail, reporter byline, both destructive actions + Dismiss", async () => {
    mountQueue(stubQueue([LISTING_ROW]));
    expect(await screen.findByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(screen.getByText("₹1,500")).toBeTruthy();
    // The reason chip stays a category chip (outline) — never a stamp (D-13).
    const reasonChip = screen.getByText("Scam or fraud");
    expect(reasonChip.className).toContain("border-border");
    expect(reasonChip.className).not.toContain("border-current");
    expect(screen.getByText("Seller asked for UPI upfront.")).toBeTruthy();
    expect(screen.getByText(/Reported by Reporter Rita · /)).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Hero Sprint pro cycle" })
        .getAttribute("href"),
    ).toBe("/listings/hero-sprint-pro-ab12cd34");
    expect(
      screen.getByRole("button", { name: "Take down listing" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ban seller" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Dismiss report" })).toBeTruthy();
  });

  it("renders a USER OPEN row: initials avatar, name with the Student fallback for a null reporter name, Ban user + Dismiss", async () => {
    mountQueue(stubQueue([USER_ROW]));
    expect(await screen.findByText("Bad Actor")).toBeTruthy();
    // The target's initials ride the seller-card pattern (32px circle).
    expect(screen.getByText("BA")).toBeTruthy();
    // reporterName null → the "Student" byline fallback.
    expect(screen.getByText(/Reported by Student · /)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ban user" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Dismiss report" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ban seller" })).toBeNull();
  });

  it("renders a resolved row: action Badge from the shared map + audit byline, and NO action buttons", async () => {
    mountQueue(stubQueue([RESOLVED_ROW]));
    // Re-pinned (18-05): the action label rides the D-13 stamp signature —
    // variant "stamp" with the muted ink on the rounded-xs stamp geometry,
    // NOT the old outline chip (border-border retires from this badge).
    const stamp = await screen.findByText("Taken down");
    expect(stamp).toBeTruthy();
    for (const cls of [
      "text-muted-foreground",
      "rounded-xs",
      "border-current",
    ]) {
      expect(stamp.className).toContain(cls);
    }
    expect(stamp.className).not.toContain("border-border");
    expect(screen.getByText(/by Admin Ava · /)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Take down listing" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Ban seller" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Dismiss report" })).toBeNull();
    // The dead target's title renders PLAIN text (no link once not live).
    expect(screen.queryByRole("link", { name: "Spam item" })).toBeNull();
    expect(screen.getByText("Spam item")).toBeTruthy();
  });

  it("degrades a gone LISTING target: 'Listing no longer available' replaces Take down while Dismiss stays", async () => {
    mountQueue(
      stubQueue([
        {
          ...LISTING_ROW,
          listing: { ...LISTING_ROW.listing, live: false },
        },
      ]),
    );
    expect(await screen.findByText("Listing no longer available")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Take down listing" }),
    ).toBeNull();
    // Ban seller still rides the user context (the SELLER is actionable even
    // when their listing is gone); Dismiss stays — the row degrades, never
    // breaks.
    expect(screen.getByRole("button", { name: "Ban seller" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Dismiss report" })).toBeTruthy();
  });

  it("renders a member-seeded stale LISTING target (listing null) — the degrade line, no Take down, no Ban, Dismiss stays, page intact", async () => {
    // The exact wire shape report.repo emits for a garbage LISTING targetId:
    // POST /api/reports accepts any non-empty id (no FK), so a member can plant
    // a target matching no Listing row — the queue maps it to listing:null
    // (user null rides LISTING_ROW already). Before the CR-03 fix this row
    // rendered a 'Ban seller' button whose click threw on a non-null assertion
    // and unmounted the whole app; the mounting below IS the crash-proof (a
    // render-time throw would fail this test).
    mountQueue(
      stubQueue([
        {
          ...LISTING_ROW,
          id: "report-stale",
          targetId: "listing-does-not-exist",
          listing: null,
        },
      ]),
    );
    // The row renders intact: reason badge + reporter byline visible.
    expect(await screen.findByText("Scam or fraud")).toBeTruthy();
    expect(screen.getByText(/Reported by Reporter Rita · /)).toBeTruthy();
    // The muted degrade line — the shared contract's stale-id promise.
    expect(screen.getByText("Listing no longer available")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Take down listing" }),
    ).toBeNull();
    // The suppression: no resolvable seller, no Ban.
    expect(screen.queryByRole("button", { name: "Ban seller" })).toBeNull();
    // Dismiss stays, present and enabled (the frictionless outcome).
    const dismiss = screen.getByRole("button", {
      name: "Dismiss report",
    }) as HTMLButtonElement;
    expect(dismiss.disabled).toBe(false);
    // The page did not unmount — the queue heading is still in the document.
    expect(screen.getByRole("heading", { name: "Moderation" })).toBeTruthy();
  });
});

describe("AdminQueuePage — Ban suppression (Pitfall 2, UI half)", () => {
  it("renders no Ban button on an ADMIN-role target row; the server re-checks regardless", async () => {
    mountQueue(
      stubQueue([
        {
          ...USER_ROW,
          user: { displayName: "Admin Ada", role: "ADMIN" },
        },
      ]),
    );
    expect(await screen.findByText("Admin Ada")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ban user" })).toBeNull();
    expect(screen.getByRole("button", { name: "Dismiss report" })).toBeTruthy();
  });

  it("renders no Ban button when the target IS the viewer (self)", async () => {
    mountQueue(stubQueue([{ ...USER_ROW, targetId: SESSION_USER.id }]));
    expect(await screen.findByText("Bad Actor")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ban user" })).toBeNull();
  });
});

describe("AdminQueuePage — Take down confirm dialog", () => {
  it("opens with the exact copy; confirming POSTs the takedown and, on settle, re-fetches the queue — no optimistic row flip", async () => {
    const rows = [LISTING_ROW];
    let queueReads = 0;
    let release!: () => void;
    const deferredPost = new Promise<Response>((resolve) => {
      release = () => resolve(jsonRes({ ok: true }));
    });
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path === "/api/admin/reports" && init?.method === undefined) {
          queueReads += 1;
          return jsonRes(rows);
        }
        if (path === "/api/admin/listings/listing-1/takedown") {
          return await deferredPost;
        }
        return jsonRes(FORBIDDEN_BODY, 404);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    mountQueue(fetchMock);
    expect(await screen.findByText("Hero Sprint pro cycle")).toBeTruthy();
    const before = queueReads;
    await userEvent.click(
      screen.getByRole("button", { name: "Take down listing" }),
    );
    // Exact UI-SPEC copy (interpolated title, email + moderator-note + can't-
    // be-undone text), destructive confirm + outline cancel.
    expect(screen.getByText("Take down this listing?")).toBeTruthy();
    expect(
      screen.getByText(
        "“Hero Sprint pro cycle” will be removed from the marketplace. The seller will be notified by email and their open chats will see a moderator note. This can't be undone.",
      ),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Keep listing",
      }),
    ).toBeTruthy();
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Take down listing",
      }),
    );
    // In flight: the busy label, dialog stays up, and NO optimistic row flip —
    // the row keeps its OPEN action row until the invalidated refetch lands
    // (text-level assert: the modal dialog aria-hides outside content, so
    // getByRole cannot see past it).
    expect(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Taking down…",
      }),
    ).toBeTruthy();
    expect(screen.getByText("Dismiss report")).toBeTruthy();
    release();
    // Success closes the dialog and the ["admin","reports"] invalidation
    // re-fetches (server truth, ≥2 reads); the row flips from REST only.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(queueReads).toBeGreaterThan(before));
    expect(
      fetchMock.mock.calls.some(
        ([input, init]) =>
          String(input) === "/api/admin/listings/listing-1/takedown" &&
          init?.method === "POST",
      ),
    ).toBe(true);
  });

  it("keeps the dialog open with the destructive alert inside on a failed takedown", async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path === "/api/admin/reports" && init?.method === undefined) {
          return jsonRes([LISTING_ROW]);
        }
        if (path === "/api/admin/listings/listing-1/takedown") {
          return jsonRes(
            { error: { code: "NOT_FOUND", message: "Listing not found." } },
            404,
          );
        }
        return jsonRes(FORBIDDEN_BODY, 404);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    mountQueue(fetchMock);
    expect(await screen.findByText("Hero Sprint pro cycle")).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Take down listing" }),
    );
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Take down listing",
      }),
    );
    // Server message verbatim INSIDE the dialog; the dialog stays open.
    expect(await screen.findByText("Listing not found.")).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Keep listing",
      }),
    ).toBeTruthy();
  });
});

describe("AdminQueuePage — Ban confirm dialog", () => {
  it("carries the listings-stay-live sentence; confirming POSTs the ban", async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path === "/api/admin/reports" && init?.method === undefined) {
          return jsonRes([USER_ROW]);
        }
        if (path === "/api/admin/users/user-9/ban") {
          return jsonRes({ ok: true });
        }
        return jsonRes(FORBIDDEN_BODY, 404);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    mountQueue(fetchMock);
    expect(await screen.findByText("Bad Actor")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Ban user" }));
    // Exact UI-SPEC copy: title + the signed-out-everywhere + listings-stay-
    // live + can't-be-undone body, "Ban user" confirm + "Keep user" cancel.
    expect(screen.getByText("Ban Bad Actor?")).toBeTruthy();
    expect(
      screen.getByText(
        "Bad Actor will be signed out everywhere immediately and won't be able to sign in again. Their listings stay live — take down any that break the rules separately. This can't be undone.",
      ),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Keep user",
      }),
    ).toBeTruthy();
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Ban user",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      fetchMock.mock.calls.some(
        ([input, init]) =>
          String(input) === "/api/admin/users/user-9/ban" &&
          init?.method === "POST",
      ),
    ).toBe(true);
  });
});

describe("AdminQueuePage — dismiss, empty, and error states", () => {
  it("dismisses without any dialog and re-fetches the queue from server truth", async () => {
    let queueReads = 0;
    let release!: () => void;
    const deferredDismiss = new Promise<Response>((resolve) => {
      release = () => resolve(jsonRes({ ok: true }));
    });
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path === "/api/admin/reports" && init?.method === undefined) {
          queueReads += 1;
          return jsonRes([USER_ROW]);
        }
        if (path === "/api/admin/reports/report-2/dismiss") {
          return await deferredDismiss;
        }
        return jsonRes(FORBIDDEN_BODY, 404);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    mountQueue(fetchMock);
    expect(await screen.findByText("Bad Actor")).toBeTruthy();
    const before = queueReads;
    await userEvent.click(
      screen.getByRole("button", { name: "Dismiss report" }),
    );
    // Busy label while in flight (held open by the deferred response); no
    // dialog ever mounts.
    expect(
      await screen.findByRole("button", { name: "Dismissing…" }),
    ).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    release();
    await waitFor(() => expect(queueReads).toBeGreaterThan(before));
  });

  it("renders the empty state with the exact copy and NO CTA", async () => {
    mountQueue(stubQueue([]));
    expect(
      await screen.findByRole("heading", { name: "No open reports" }),
    ).toBeTruthy();
    // Re-pinned onto the EmptyState seam (18-05 re-house) — copy byte-identical;
    // the heading rides the component's h2 (the heading role survives) and the
    // re-house renders EmptyState WITHOUT an action.
    const emptyState = document.querySelector('[data-slot="empty-state"]');
    expect(emptyState).not.toBeNull();
    expect(emptyState!.querySelector("h2")?.textContent).toBe(
      "No open reports",
    );
    expect(
      screen.getByText(
        "When members report listings or users, they'll show up here for review.",
      ),
    ).toBeTruthy();
    // An empty queue is the good state — no CTA anywhere on the page.
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("re-houses the 403 into ErrorState with the server copy verbatim in the heading slot and Try again re-firing the queue (the server's requireAdmin stays authoritative)", async () => {
    mountQueue(stubQueue(() => jsonRes(FORBIDDEN_BODY, 403)));
    expect(await screen.findByText("Admin access required.")).toBeTruthy();
    // Re-pinned onto the ErrorState seam (18-05 re-house) with the WR-03
    // server-message convention: the parsed 403 copy rides the heading slot
    // verbatim; the fixed cause is absent; the body is the next-step sentence.
    const errorState = document.querySelector('[data-slot="error-state"]');
    expect(errorState).not.toBeNull();
    expect(errorState!.querySelector("h2")?.textContent).toBe(
      "Admin access required.",
    );
    expect(
      screen.getByText("Check your connection and try again."),
    ).toBeTruthy();
    expect(screen.queryByText("Can't reach the marketplace")).toBeNull();
    const retry = screen.getByRole("button", { name: "Try again" });
    expect(retry).toBeTruthy();
    await userEvent.click(retry);
    await waitFor(() =>
      expect(screen.getByText("Admin access required.")).toBeTruthy(),
    );
  });

  it("re-houses the fixed network fallback into ErrorState when the fetch throws", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    mountQueue(vi.fn());
    // Re-pinned onto the ErrorState seam (18-05 re-house): the fixed cause
    // rides the heading slot and the next-step sentence the body — the
    // combined sentinel no longer renders as one string.
    expect(
      await screen.findByText("Check your connection and try again."),
    ).toBeTruthy();
    const errorState = document.querySelector('[data-slot="error-state"]');
    expect(errorState).not.toBeNull();
    expect(errorState!.querySelector("h2")?.textContent).toBe(
      "Can't reach the marketplace",
    );
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

// MOTION-03 keepPreviousData (19-01): the queue key is constant (no
// user-action variable part), so the honest pins are remount/refetch silence:
// pre-seeded rows render with no skeleton, and a held background refetch
// never unmounts them to a skeleton. Assertions key on skeleton DOM presence
// (isPending semantics), never isLoading.
describe("AdminQueuePage — keepPreviousData remount/refetch silence (MOTION-03)", () => {
  it("renders pre-seeded rows immediately with no skeleton and never unmounts them mid-refetch", async () => {
    // The wire is HELD: nothing but the pre-seed can put rows on the page, and
    // the background refetch it triggers stays observable.
    let resolveRefetch!: (res: Response) => void;
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path === "/api/admin/reports" && init?.method === undefined) {
          return new Promise<Response>((resolve) => {
            resolveRefetch = resolve;
          });
        }
        return jsonRes(FORBIDDEN_BODY, 404);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    useSession.setState({ status: "authenticated", user: SESSION_USER });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    // (a) PRE-seed the queue key on the fresh client — before the page ever
    // mounts (the cached shape IS the parsed rows array).
    queryClient.setQueryData(["admin", "reports"], [LISTING_ROW]);
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <AdminQueuePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(0);
    expect(document.querySelector('[data-slot="empty-state"]')).toBeNull();
    // (b) Held background refetch: the rendered rows NEVER unmount to a
    // skeleton mid-refetch — the swap-silence contract at the surface level.
    act(() => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "reports"] });
    });
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(0);
    // The refetch lands server truth; the rows swap in place.
    resolveRefetch(jsonRes([USER_ROW]));
    await waitFor(() =>
      expect(screen.queryByText("Hero Sprint pro cycle")).toBeNull(),
    );
    expect(screen.getByText("Bad Actor")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(0);
  });
});

// STATES-03 stale-data label (19-03): the byte-locked muted "Offline — showing
// saved data" row at the data-region top while offline AND the queue query
// holds rendered data (isSuccess), never over skeletons/errors, clearing the
// moment connectivity returns. The offline seam is onlineManager.setOnline —
// the ONE source (19-02's useIsOffline); hygiene resets with setOnline(true)
// in both hooks so offline state never leaks across tests, and every presence
// pin renders data online FIRST, then flips the manager (a query mounted
// already-offline with no cache pauses and holds skeletons).
describe("AdminQueuePage — offline stale-data label (19-03, STATES-03)", () => {
  const OFFLINE_LABEL = "Offline — showing saved data";

  beforeEach(() => {
    onlineManager.setOnline(true);
  });

  afterEach(() => {
    cleanup();
    onlineManager.setOnline(true);
  });

  it("shows the byte-locked label above the list while offline with rendered rows, absent while online", async () => {
    mountQueue(stubQueue([LISTING_ROW]));
    expect(await screen.findByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(screen.queryByText(OFFLINE_LABEL)).toBeNull();
    act(() => {
      onlineManager.setOnline(false);
    });
    const label = screen.getByText(OFFLINE_LABEL);
    expect(label.getAttribute("role")).toBe("status");
    expect(label.className).toContain("text-sm");
    expect(label.className).toContain("text-muted-foreground");
    // The 14px label rung — never text-xs.
    expect(label.className).not.toContain("text-xs");
    // ONE mount ABOVE the success content — the label precedes the list.
    expect(
      label.compareDocumentPosition(screen.getByText("Hero Sprint pro cycle")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("never renders over skeletons — absent while the first load is held offline (isPending)", async () => {
    let release!: (res: Response) => void;
    const deferred = new Promise<Response>((resolve) => {
      release = resolve;
    });
    mountQueue(stubQueue(() => deferred));
    expect(
      document.querySelectorAll('[data-slot="skeleton"]').length,
    ).toBeGreaterThan(0);
    act(() => {
      onlineManager.setOnline(false);
    });
    // The paused first load keeps the skeletons; the isSuccess gate holds.
    expect(
      document.querySelectorAll('[data-slot="skeleton"]').length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(OFFLINE_LABEL)).toBeNull();
    release(jsonRes([]));
  });

  it("never renders over the error branch — absent while offline after a failed fetch", async () => {
    mountQueue(
      stubQueue(() =>
        jsonRes({ error: { code: "INTERNAL", message: "boom" } }, 500),
      ),
    );
    expect(await screen.findByText("boom")).toBeTruthy();
    expect(document.querySelector('[data-slot="error-state"]')).not.toBeNull();
    act(() => {
      onlineManager.setOnline(false);
    });
    expect(screen.queryByText(OFFLINE_LABEL)).toBeNull();
    expect(document.querySelector('[data-slot="error-state"]')).not.toBeNull();
  });

  it("clears the moment connectivity returns — setOnline(true) drops the label while the rows stay", async () => {
    mountQueue(stubQueue([LISTING_ROW]));
    expect(await screen.findByText("Hero Sprint pro cycle")).toBeTruthy();
    act(() => {
      onlineManager.setOnline(false);
    });
    expect(screen.getByText(OFFLINE_LABEL)).toBeTruthy();
    act(() => {
      onlineManager.setOnline(true);
    });
    expect(screen.queryByText(OFFLINE_LABEL)).toBeNull();
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
  });
});

// 20-02 Task 1 (MOTION-02): both moderation popup+backdrop pairs carry the
// locked enter/exit recipe. jsdom performs no layout — the class list IS the
// contract. Additive pins; zero existing assertions touched.
const MOTION_POPUP_CLASSES = [
  "duration-(--motion-enter)",
  "ease-(--ease-standard)",
  "data-open:animate-in",
  "data-open:fade-in",
  "data-open:slide-in-from-bottom-2",
  "data-closed:animate-out",
  "data-closed:fade-out",
  "data-closed:slide-out-to-bottom-2",
  "data-closed:duration-(--motion-exit)",
];
const MOTION_BACKDROP_CLASSES = [
  "duration-(--motion-enter)",
  "ease-(--ease-standard)",
  "data-open:animate-in",
  "data-open:fade-in",
  "data-closed:animate-out",
  "data-closed:fade-out",
  "data-closed:duration-(--motion-exit)",
];

describe("AdminQueuePage — MOTION-02 moderation dialog choreography (20-02)", () => {
  it("the take-down pair carries the locked enter/exit recipe", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/admin/reports") return jsonRes([LISTING_ROW]);
      return jsonRes(FORBIDDEN_BODY, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    mountQueue(fetchMock);
    await screen.findByText("Hero Sprint pro cycle");
    await user.click(screen.getByRole("button", { name: "Take down listing" }));
    const dialog = screen.getByRole("dialog");
    for (const cls of MOTION_POPUP_CLASSES) {
      expect(dialog.className).toContain(cls);
    }
    const backdropClasses =
      (document.querySelector(`[class*="${["bg", "-black/50"].join("")}"]`)
        ?.className as string) ?? "";
    for (const cls of MOTION_BACKDROP_CLASSES) {
      expect(backdropClasses).toContain(cls);
    }
  });

  it("the ban pair carries the locked enter/exit recipe", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/admin/reports") return jsonRes([USER_ROW]);
      return jsonRes(FORBIDDEN_BODY, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    mountQueue(fetchMock);
    await screen.findByText("Bad Actor");
    await user.click(screen.getByRole("button", { name: "Ban user" }));
    const dialog = screen.getByRole("dialog");
    for (const cls of MOTION_POPUP_CLASSES) {
      expect(dialog.className).toContain(cls);
    }
    const backdropClasses =
      (document.querySelector(`[class*="${["bg", "-black/50"].join("")}"]`)
        ?.className as string) ?? "";
    for (const cls of MOTION_BACKDROP_CLASSES) {
      expect(backdropClasses).toContain(cls);
    }
  });
});

// 20-03 Task 1 (MOTION-04, TDD RED→GREEN): both moderation confirm buttons
// gain the Loader2 spinner + aria-busy while busy — byte-identical
// "Taking down…"/"Banning…" labels — and carry NEITHER at rest. Busy driven by
// deferred POSTs (the suites' established idiom).
describe("AdminQueuePage — MOTION-04 moderation confirm pending affordance (20-03)", () => {
  it("the take-down confirm gains the spinner + aria-busy while busy — neither present at rest", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path === "/api/admin/reports" && init?.method === undefined) {
          return jsonRes([LISTING_ROW]);
        }
        if (path === "/api/admin/listings/listing-1/takedown") {
          return new Promise<Response>(() => {});
        }
        return jsonRes(FORBIDDEN_BODY, 404);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    mountQueue(fetchMock);
    await screen.findByText("Hero Sprint pro cycle");
    await user.click(screen.getByRole("button", { name: "Take down listing" }));
    const confirm = within(screen.getByRole("dialog")).getByRole("button", {
      name: "Take down listing",
    });
    // At rest (dialog open, not yet confirmed): neither present.
    expect(confirm.querySelector("svg.animate-spin")).toBeNull();
    expect(confirm.hasAttribute("aria-busy")).toBe(false);
    await user.click(confirm);
    const busy = within(screen.getByRole("dialog")).getByRole("button", {
      name: "Taking down…",
    });
    const spinner = busy.querySelector("svg.animate-spin");
    expect(spinner).not.toBeNull();
    expect(spinner?.getAttribute("aria-hidden")).toBe("true");
    expect(busy.getAttribute("aria-busy")).toBe("true");
  });

  it("the ban confirm gains the spinner + aria-busy while busy — neither present at rest", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path === "/api/admin/reports" && init?.method === undefined) {
          return jsonRes([USER_ROW]);
        }
        if (path === "/api/admin/users/user-9/ban") {
          return new Promise<Response>(() => {});
        }
        return jsonRes(FORBIDDEN_BODY, 404);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    mountQueue(fetchMock);
    await screen.findByText("Bad Actor");
    await user.click(screen.getByRole("button", { name: "Ban user" }));
    const confirm = within(screen.getByRole("dialog")).getByRole("button", {
      name: "Ban user",
    });
    // At rest: neither present.
    expect(confirm.querySelector("svg.animate-spin")).toBeNull();
    expect(confirm.hasAttribute("aria-busy")).toBe(false);
    await user.click(confirm);
    const busy = within(screen.getByRole("dialog")).getByRole("button", {
      name: "Banning…",
    });
    const spinner = busy.querySelector("svg.animate-spin");
    expect(spinner).not.toBeNull();
    expect(spinner?.getAttribute("aria-hidden")).toBe("true");
    expect(busy.getAttribute("aria-busy")).toBe("true");
  });
});

// 20-03 Task 2 (MOTION-04): the dismiss button carries aria-busy while its
// row's dismiss is in flight and omits it at rest. Additive case.
describe("AdminQueuePage — MOTION-04 dismiss aria-busy (20-03)", () => {
  it("the dismiss button carries aria-busy while dismissing and omits it at rest", async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path === "/api/admin/reports" && init?.method === undefined) {
          return jsonRes([LISTING_ROW]);
        }
        if (init?.method === "POST" && path.endsWith("/dismiss")) {
          return new Promise<Response>(() => {});
        }
        return jsonRes(FORBIDDEN_BODY, 404);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    mountQueue(fetchMock);
    await screen.findByText("Hero Sprint pro cycle");
    const rest = screen.getByRole("button", { name: "Dismiss report" });
    expect(rest.hasAttribute("aria-busy")).toBe(false);
    await userEvent.click(rest);
    const busy = screen.getByRole("button", { name: "Dismissing…" });
    expect(busy.getAttribute("aria-busy")).toBe("true");
  });
});
