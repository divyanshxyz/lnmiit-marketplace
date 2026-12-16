import {
  SYSTEM_NOTE_RESERVED,
  type Message,
  type MessagesPage,
} from "@lnm/shared";
import { useQueryClient } from "@tanstack/react-query";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, type ReactNode } from "react";
import { Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initSocketBridge } from "../lib/socket";
import { renderListings } from "../test/listings-ui";
import { ChatRoomPage } from "./ChatRoomPage";
import { useSession } from "../stores/session";

// S8 room suite (05-06 Task 3): the header anatomy (back/strip Link/presence
// dot states), the E11 banner + chat:join wiring, the E5 history matrix
// (empty/skeleton/error/populated/grouping/system notes/wrapping/offer slot/
// load-earlier), the E6 send lifecycle (optimistic -> firm -> failed-ring
// retry -> 429/network alert slots), and the live fan-in through the REAL
// bridge (validated append, echo dedupe, garbage dropped, markSeen re-arm).
// Transport seam: socket.io-client is mocked to a controllable fake — jsdom
// never opens a real socket; initSocketBridge runs for real against the
// render's QueryClient so receive() drives the production handlers.

const { fakeSocket } = vi.hoisted(() => {
  type Handler = (payload: unknown) => void;
  const handlers = new Map<string, Set<Handler>>();
  const socket = {
    connected: false,
    on: vi.fn((event: string, handler: Handler) => {
      const set = handlers.get(event) ?? new Set<Handler>();
      set.add(handler);
      handlers.set(event, set);
      return socket;
    }),
    off: vi.fn((event: string) => {
      handlers.delete(event);
    }),
    emit: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
    /** Drive a server->client event through the registered handlers. */
    receive(event: string, payload?: unknown): void {
      for (const handler of [...(handlers.get(event) ?? [])]) {
        handler(payload);
      }
    },
  };
  return { fakeSocket: socket };
});

vi.mock("socket.io-client", () => ({
  io: vi.fn(() => fakeSocket),
}));

function jsonRes(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// Fixtures — SESSION_USER.id ("u1") is the viewer; "user-2" the counterpart.
const ROOM_DETAIL = {
  id: "room-1",
  myRole: "buyer",
  listing: {
    slug: "hero-sprint-pro-ab12cd34",
    title: "Hero Sprint pro cycle",
    price: 150000,
    status: "AVAILABLE",
    coverPublicId: "listings/cover01",
  },
  counterpart: { id: "user-2", displayName: "Riya Seller" },
};

function counterpartText(overrides: Partial<Message> = {}): Message {
  return {
    id: "m-1",
    roomId: "room-1",
    createdAt: new Date(Date.now() - 3_600_000).toISOString(), // "1h ago"
    kind: "TEXT",
    senderId: "user-2",
    body: "Is this still available?",
    offer: null,
    ...overrides,
  } as Message;
}

function ownText(overrides: Partial<Message> = {}): Message {
  return {
    id: "m-own-1",
    roomId: "room-1",
    createdAt: new Date(Date.now() - 30_000).toISOString(), // "just now"
    kind: "TEXT",
    senderId: "u1",
    body: "Can you do 1200?",
    offer: null,
    ...overrides,
  } as Message;
}

function page(
  messages: Message[],
  nextCursor: string | null = null,
): MessagesPage {
  return { messages, nextCursor };
}

/** Deferred response seam for controllable in-flight fetches. */
function deferred() {
  let release!: (res: Response) => void;
  const promise = new Promise<Response>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

type RouteHandler = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Response | Promise<Response>;

/** Fetch mock keyed "METHOD /path" (full URL incl. query); unrouted -> 404.
 * Handlers receive the fetch (input, init) — POST-body assertions read
 * init.body directly. */
function makeFetch(handlers: Record<string, RouteHandler>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${(init?.method ?? "GET").toUpperCase()} ${String(input)}`;
    const handler = handlers[key];
    if (handler) return handler(input, init);
    return jsonRes({ error: { code: "NOT_FOUND", message: "unrouted" } }, 404);
  });
}

type FetchMock = ReturnType<typeof makeFetch>;

/** The bridge mounts once around the room route (as App does at its root) —
 * initialized with the render's QueryClient so receive() drives the real
 * production handlers against the cache the page reads. */
function BridgeMount({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  useEffect(() => initSocketBridge(queryClient), [queryClient]);
  return <>{children}</>;
}

function mountRoomWithFetch(fetchMock: FetchMock, route = "/chats/room-1") {
  vi.stubGlobal("fetch", fetchMock);
  return renderListings(
    <BridgeMount>
      <Routes>
        <Route path="/chats/:roomId" element={<ChatRoomPage />} />
        <Route path="/chats" element={<div>hub-probe</div>} />
        {/* 06-04: the D-15 Safety link's target — the probe asserts the
            room-header shield button navigates client-side. */}
        <Route path="/safety" element={<div>safety-probe</div>} />
      </Routes>
    </BridgeMount>,
    { route, session: "authenticated" },
  );
}

function mount(handlers: Record<string, RouteHandler>, route?: string) {
  const fetchMock = makeFetch(handlers);
  return { fetchMock, ...mountRoomWithFetch(fetchMock, route) };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  fakeSocket.receive("disconnect"); // reset the connection store
  useSession.setState({ status: "loading", user: null });
});

describe("ChatRoomPage — S8 header anatomy (E4)", () => {
  it("renders back button, the strip as ONE Link (thumb/title/price/badge), and the counterpart block", async () => {
    const { container } = mount({
      "GET /api/chats/room-1": () => jsonRes(ROOM_DETAIL),
      "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
      "GET /api/chats/room-1/messages": () => jsonRes(page([])),
    });
    await screen.findByText("Hero Sprint pro cycle");
    // Back: ghost icon button with the contract aria-label.
    expect(screen.getByRole("button", { name: "Back to chats" })).toBeTruthy();
    // The strip is ONE Link into the detail page carrying thumb, title,
    // price, and the S3.1 status badge.
    const strip = container.querySelector(
      'a[href="/listings/hero-sprint-pro-ab12cd34"]',
    );
    expect(strip).not.toBeNull();
    const thumb = strip?.querySelector("img");
    expect(thumb?.getAttribute("src")).toContain(
      "f_auto,q_auto,w_400,h_400,c_fill",
    );
    expect(thumb?.className).toContain("rounded-md");
    expect(thumb?.className).toContain("object-cover");
    // The strip price rides the figures rule (18-04): mono tabular numerals.
    const price = screen.getByText("₹1,500");
    expect(price.className).toContain("font-mono");
    expect(price.className).toContain("tabular-nums");
    // The strip status badge speaks the stamp ink set (paper-ground, 18-04).
    const badge = screen.getByText("Available");
    expect(badge.className).toContain("rounded-xs");
    expect(badge.className).toContain("text-success");
    // Counterpart name + the presence pair (in-room scope only, offline default).
    expect(screen.getByText("Riya Seller")).toBeTruthy();
    expect(screen.getByText("Offline")).toBeTruthy();
    expect(screen.queryByText("Online")).toBeNull();
  });

  it("flips the presence dot/label through the bridge-written cache (online bg-primary, offline muted)", async () => {
    mount({
      "GET /api/chats/room-1": () => jsonRes(ROOM_DETAIL),
      "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
      "GET /api/chats/room-1/messages": () => jsonRes(page([])),
    });
    await screen.findByText("Riya Seller");
    // Default while the map is absent: offline (muted 8px dot). The dot is
    // the first child of the presence row span.
    const offlineDot = screen.getByText("Offline").firstElementChild;
    expect(offlineDot?.className).toContain("bg-muted-foreground/50");
    expect(offlineDot?.className).toContain("size-2");
    fakeSocket.receive("presence:update", {
      roomId: "room-1",
      userId: "user-2",
      online: true,
    });
    expect(await screen.findByText("Online")).toBeTruthy();
    const onlineDot = screen.getByText("Online").firstElementChild;
    expect(onlineDot?.className).toContain("bg-primary");
    fakeSocket.receive("presence:update", {
      roomId: "room-1",
      userId: "user-2",
      online: false,
    });
    expect(await screen.findByText("Offline")).toBeTruthy();
  });

  it("renders the skeleton header without presence while the room loads, back button already functional", async () => {
    const pending = deferred();
    const { container } = mount({
      "GET /api/chats/room-1": () => pending.promise,
      "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
      "GET /api/chats/room-1/messages": () => jsonRes(page([])),
    });
    expect(screen.getByRole("button", { name: "Back to chats" })).toBeTruthy();
    expect(
      container.querySelector('header [data-slot="skeleton"]'),
    ).not.toBeNull();
    // Presence NEVER renders on a skeleton (E4).
    expect(screen.queryByText("Online")).toBeNull();
    expect(screen.queryByText("Offline")).toBeNull();
    pending.release(jsonRes(ROOM_DETAIL));
    expect(await screen.findByText("Riya Seller")).toBeTruthy();
  });

  it("mounts the ErrorState re-house + Try again on room failure with the back button functional above (19-05 re-pin — the parsed server message rides the heading verbatim)", async () => {
    const { container } = mount({
      "GET /api/chats/room-1": () =>
        jsonRes({ error: { code: "INTERNAL", message: "boom" } }, 500),
      "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
      "GET /api/chats/room-1/messages": () => jsonRes(page([])),
    });
    // 19-05 re-house: the room joins the five-surface page-scope error set —
    // the WR-03 server-message convention (the 18-04 hub re-pin idiom): the
    // parsed server message rides the heading slot verbatim, the fixed cause
    // stays out of the way, the body is the next-step sentence.
    expect(await screen.findByText("boom")).toBeTruthy();
    const errorState = container.querySelector('[data-slot="error-state"]');
    expect(errorState).not.toBeNull();
    expect(errorState?.querySelector("h2")?.textContent).toBe("boom");
    expect(
      screen.getByText("Check your connection and try again."),
    ).toBeTruthy();
    expect(
      screen.queryByText(
        "Can't reach the marketplace. Check your connection and try again.",
      ),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back to chats" })).toBeTruthy();
    // No partial room: no composer, no strip.
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
    expect(screen.queryByText("Hero Sprint pro cycle")).toBeNull();
  });

  it("renders the gone state on 404 with no partial room", async () => {
    mount({
      "GET /api/chats/room-1": () =>
        jsonRes({ error: { code: "NOT_FOUND", message: "nope" } }, 404),
      "POST /api/chats/room-1/seen": () =>
        jsonRes({ error: { code: "NOT_FOUND", message: "nope" } }, 404),
      "GET /api/chats/room-1/messages": () =>
        jsonRes({ error: { code: "NOT_FOUND", message: "nope" } }, 404),
    });
    expect(
      await screen.findByText("This chat is no longer available."),
    ).toBeTruthy();
    expect(screen.getByText("Back to chats")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
    expect(screen.queryByText("Hero Sprint pro cycle")).toBeNull();
  });
});

describe("ChatRoomPage — E11 connection banner + chat:join wiring", () => {
  it("renders while the socket is disconnected and clears on connect", async () => {
    mount({
      "GET /api/chats/room-1": () => jsonRes(ROOM_DETAIL),
      "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
      "GET /api/chats/room-1/messages": () => jsonRes(page([])),
    });
    expect(
      await screen.findByText("Connection lost — reconnecting…"),
    ).toBeTruthy();
    fakeSocket.receive("connect");
    await waitFor(() => {
      expect(screen.queryByText("Connection lost — reconnecting…")).toBeNull();
    });
    fakeSocket.receive("disconnect");
    expect(
      await screen.findByText("Connection lost — reconnecting…"),
    ).toBeTruthy();
  });

  it("emits chat:join for the active room once the socket connects (rejoin on reconnect)", async () => {
    mount({
      "GET /api/chats/room-1": () => jsonRes(ROOM_DETAIL),
      "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
      "GET /api/chats/room-1/messages": () => jsonRes(page([])),
    });
    await screen.findByText("Riya Seller");
    expect(fakeSocket.emit).not.toHaveBeenCalledWith("chat:join", {
      roomId: "room-1",
    });
    fakeSocket.receive("connect");
    await waitFor(() => {
      expect(fakeSocket.emit).toHaveBeenCalledWith("chat:join", {
        roomId: "room-1",
      });
    });
  });
});

describe("ChatRoomPage — E5 message list states", () => {
  const baseHandlers = (messages: RouteHandler) => ({
    "GET /api/chats/room-1": () => jsonRes(ROOM_DETAIL),
    "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
    "GET /api/chats/room-1/messages": messages,
  });

  it("renders the documented fresh-room line and keeps the composer usable (D-04)", async () => {
    mount(baseHandlers(() => jsonRes(page([]))));
    expect(
      await screen.findByText(
        "No messages yet — start the conversation below.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeTruthy();
  });

  it("renders bubble skeletons while history loads, then the populated list", async () => {
    const pending = deferred();
    const { container } = mount(baseHandlers(() => pending.promise));
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-slot="skeleton"]').length,
      ).toBeGreaterThan(0);
    });
    expect(screen.queryByText(/No messages yet/)).toBeNull();
    pending.release(jsonRes(page([counterpartText()])));
    expect(await screen.findByText("Is this still available?")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(0);
  });

  it("mounts the destructive Alert with the two-tone split copy on history failure; retry re-fires the query (19-05 re-pin — the combined copy split onto two explicit-ink spans)", async () => {
    let messagesCalls = 0;
    mountRoomWithFetch(
      makeFetch({
        "GET /api/chats/room-1": () => jsonRes(ROOM_DETAIL),
        "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
        "GET /api/chats/room-1/messages": () => {
          messagesCalls += 1;
          return messagesCalls === 1
            ? jsonRes({ error: { code: "INTERNAL", message: "boom" } }, 500)
            : jsonRes(page([counterpartText()]));
        },
      }),
    );
    // 19-05: the Alert stays and its copy splits two-tone — the cause and
    // next-step strings render as separate spans (the combined sentinel no
    // longer matches a single element here; it survives in the composer
    // alert and offer-dialog fallback pins below).
    expect(await screen.findByText("Can't reach the marketplace")).toBeTruthy();
    expect(
      screen.getByText("Check your connection and try again."),
    ).toBeTruthy();
    expect(
      screen.queryByText(
        "Can't reach the marketplace. Check your connection and try again.",
      ),
    ).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Is this still available?")).toBeTruthy();
    expect(messagesCalls).toBeGreaterThanOrEqual(2);
  });

  it("groups two consecutive own messages under ONE timestamp (oldest reads first)", async () => {
    const { container } = mount(
      baseHandlers(() =>
        jsonRes(
          // The page is NEWEST-first on the wire: "I can pick up today" is
          // the newest (renders last under the run timestamp).
          page([
            ownText({ id: "m-own-2", body: "I can pick up today" }),
            ownText({ id: "m-own-1", body: "Can you do 1200?" }),
          ]),
        ),
      ),
    );
    await screen.findByText("I can pick up today");
    // Two bubbles, ONE run timestamp under the last bubble.
    expect(screen.getByText("Can you do 1200?")).toBeTruthy();
    expect(screen.getAllByText("just now").length).toBe(1);
    const ownRun = screen.getByText("I can pick up today").parentElement;
    expect(ownRun?.className).toContain("items-end");
    expect(container.textContent?.indexOf("Can you do 1200?")).toBeLessThan(
      container.textContent?.indexOf("I can pick up today") ?? 0,
    );
  });

  it("renders the counterpart run led by the 32px initials avatar in the outlined card style", async () => {
    mount(baseHandlers(() => jsonRes(page([counterpartText()]))));
    await screen.findByText("Is this still available?");
    const run = screen.getByText("Is this still available?").parentElement;
    expect(run?.className).toContain("items-start");
    const avatar = run?.firstElementChild as HTMLElement | null;
    expect(avatar?.className).toContain("size-8");
    expect(avatar?.className).toContain("bg-secondary");
    expect(avatar?.textContent).toBe("RS");
    expect(screen.getByText("1h ago")).toBeTruthy();
    const bubble = screen.getByText("Is this still available?");
    expect(bubble.className).toContain("bg-card");
    expect(bubble.className).toContain("ring-1");
  });

  it("renders system notes centered without a bubble and breaks same-sender runs around them", async () => {
    mount(
      baseHandlers(() =>
        jsonRes(
          page([
            ownText({ id: "m-own-1", body: "See you at the gate" }),
            {
              id: "m-sys-1",
              roomId: "room-1",
              createdAt: new Date(Date.now() - 20_000).toISOString(),
              kind: "SYSTEM",
              senderId: null,
              body: SYSTEM_NOTE_RESERVED,
              offer: null,
            },
            ownText({ id: "m-own-2", body: "Congrats!" }),
          ]),
        ),
      ),
    );
    const note = await screen.findByText(SYSTEM_NOTE_RESERVED);
    expect(note.className).toContain("text-center");
    expect(note.className).toContain("text-sm");
    expect(note.className).not.toContain("rounded-xl");
    // The system note broke the own-run: each side carries its OWN timestamp.
    expect(screen.getAllByText("just now").length).toBe(2);
  });

  it("wraps a 2000-char message (whitespace-pre-wrap present, no truncate class)", async () => {
    mount(
      baseHandlers(() => jsonRes(page([ownText({ body: "x".repeat(2000) })]))),
    );
    const bubble = await screen.findByText("x".repeat(2000));
    expect(bubble.className).toContain("whitespace-pre-wrap");
    expect(bubble.className).not.toContain("truncate");
    expect(bubble.className).toContain("max-w-[75%]");
  });

  it("renders an OFFER message as the aligned card slot (framing, amount, chip) for 05-07 to fill", async () => {
    mount(
      baseHandlers(() =>
        jsonRes(
          page([
            {
              id: "m-offer-1",
              roomId: "room-1",
              createdAt: new Date(Date.now() - 60_000).toISOString(),
              kind: "OFFER",
              senderId: "user-2",
              body: null,
              offer: {
                id: "offer-1",
                roomId: "room-1",
                authorId: "user-2",
                amount: 120000,
                status: "PENDING",
                createdAt: new Date(Date.now() - 60_000).toISOString(),
              },
            } satisfies Message,
          ]),
        ),
      ),
    );
    expect(await screen.findByText("Riya Seller offered")).toBeTruthy();
    expect(screen.getByText("₹1,200")).toBeTruthy();
    expect(screen.getByText("Pending")).toBeTruthy();
  });

  it("shows the Load earlier messages button with an older cursor, disables busy, and prepends the older page", async () => {
    const olderPage = deferred();
    const { container } = mountRoomWithFetch(
      makeFetch({
        "GET /api/chats/room-1": () => jsonRes(ROOM_DETAIL),
        "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
        "GET /api/chats/room-1/messages": () =>
          jsonRes(page([ownText({ id: "m-new" })], "older-page-token")),
        "GET /api/chats/room-1/messages?cursor=older-page-token": () =>
          olderPage.promise,
      }),
    );
    const user = userEvent.setup();
    const button = await screen.findByRole("button", {
      name: "Load earlier messages",
    });
    await user.click(button);
    // Busy: disabled with the Loading… label while the older page fetches.
    const busy = screen.getByRole("button", { name: "Loading…" });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    olderPage.release(
      jsonRes(page([counterpartText({ id: "m-old", body: "Older question" })])),
    );
    expect(await screen.findByText("Older question")).toBeTruthy();
    // Older page prepends (DOM reads oldest -> newest); exhaustion hides the
    // button — a chat list never advertises "the end".
    expect(container.textContent?.indexOf("Older question")).toBeLessThan(
      container.textContent?.indexOf("Can you do 1200?") ?? 0,
    );
    expect(
      screen.queryByRole("button", { name: "Load earlier messages" }),
    ).toBeNull();
  });
});

describe("ChatRoomPage — E6 send lifecycle (REST-first)", () => {
  /** Controllable POST queue for the message endpoint; everything else green. */
  function sendSetup() {
    const postQueue: Array<(res: Response) => void> = [];
    const fetchMock = makeFetch({
      "GET /api/chats/room-1": () => jsonRes(ROOM_DETAIL),
      "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
      "GET /api/chats/room-1/messages": () => jsonRes(page([])),
      "POST /api/chats/room-1/messages": () =>
        new Promise<Response>((resolve) => {
          postQueue.push(resolve);
        }),
    });
    return { fetchMock, postQueue };
  }

  function ack(body: string, id = "srv-1"): Response {
    return jsonRes(ownText({ id, body, createdAt: new Date().toISOString() }));
  }

  it("renders the optimistic bubble dimmed with no timestamp, then firms it on the REST ack", async () => {
    const { fetchMock, postQueue } = sendSetup();
    mountRoomWithFetch(fetchMock);
    const user = userEvent.setup();
    const input = screen.getByRole("textbox", { name: "Message" });
    await user.type(input, "Can you do 1200?");
    expect(
      (
        screen.getByRole("button", {
          name: "Send message",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    await user.click(screen.getByRole("button", { name: "Send message" }));
    // Optimistic: dimmed bubble, NO timestamp; the input cleared immediately
    // (rapid sends never block each other).
    const optimistic = await screen.findByText("Can you do 1200?");
    expect(optimistic.className).toContain("opacity-60");
    expect(optimistic.className).not.toContain("ring-destructive");
    expect(screen.queryByText("just now")).toBeNull();
    expect((input as HTMLInputElement).value).toBe("");
    expect(
      (
        screen.getByRole("button", {
          name: "Send message",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    postQueue[0]?.(ack("Can you do 1200?"));
    // Firm: the server bubble at full opacity WITH its timestamp — exactly one.
    await waitFor(() => {
      expect(screen.getByText("Can you do 1200?").className).not.toContain(
        "opacity-60",
      );
    });
    expect(screen.getByText("just now")).toBeTruthy();
    expect(screen.getAllByText("Can you do 1200?").length).toBe(1);
  });

  it("renders the failed bubble with the retry ring; tapping the bubble re-runs the POST", async () => {
    const { fetchMock, postQueue } = sendSetup();
    mountRoomWithFetch(fetchMock);
    const user = userEvent.setup();
    const input = screen.getByRole("textbox", { name: "Message" });
    await user.type(input, "Can you do 1200?");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    postQueue[0]?.(
      jsonRes({ error: { code: "INTERNAL", message: "boom" } }, 500),
    );
    // Wait out the optimistic->failed flip (the optimistic bubble carries the
    // same body while the POST settles).
    await waitFor(() => {
      expect(screen.getByText("Can you do 1200?").className).toContain(
        "ring-destructive",
      );
    });
    const failed = screen.getByText("Can you do 1200?");
    expect(failed.className).not.toContain("opacity-60");
    expect(screen.getByText("Not sent. Tap to retry.")).toBeTruthy();
    const postCalls = () =>
      fetchMock.mock.calls.filter(
        ([, init]) => (init as RequestInit | undefined)?.method === "POST",
      ).length;
    const postsBefore = postCalls();
    await user.click(failed);
    expect(postCalls()).toBe(postsBefore + 1);
    // The retry re-enters the dimmed sending state, then firms on the ack.
    await waitFor(() => {
      expect(screen.getByText("Can you do 1200?").className).toContain(
        "opacity-60",
      );
    });
    postQueue[1]?.(ack("Can you do 1200?"));
    // The ack render lands the server bubble AND its timestamp together —
    // gate on the timestamp (the sending state also has no ring).
    await screen.findByText("just now");
    expect(screen.getByText("Can you do 1200?").className).not.toContain(
      "ring-destructive",
    );
  });

  it("mounts the 429 rate-limit alert above the composer and leaves the input usable", async () => {
    const { fetchMock, postQueue } = sendSetup();
    mountRoomWithFetch(fetchMock);
    const user = userEvent.setup();
    const input = screen.getByRole("textbox", {
      name: "Message",
    }) as HTMLInputElement;
    await user.type(input, "Can you do 1200?");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    postQueue[0]?.(
      jsonRes({ error: { code: "RATE_LIMITED", message: "slow down" } }, 429),
    );
    expect(
      await screen.findByText(
        "You're sending messages too quickly. Try again in a moment.",
      ),
    ).toBeTruthy();
    // The input is NOT blocked: cleared, enabled, ready for the next send.
    expect(input.value).toBe("");
    expect(input.disabled).toBe(false);
    await user.type(input, "ok later then");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    expect(screen.getByText("ok later then")).toBeTruthy();
  });

  it("mounts the standard network copy for a thrown fetch (network failure on send)", async () => {
    const fetchMock = makeFetch({
      "GET /api/chats/room-1": () => jsonRes(ROOM_DETAIL),
      "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
      "GET /api/chats/room-1/messages": () => jsonRes(page([])),
      "POST /api/chats/room-1/messages": () => {
        throw new TypeError("Failed to fetch");
      },
    });
    mountRoomWithFetch(fetchMock);
    const user = userEvent.setup();
    const input = await screen.findByRole("textbox", { name: "Message" });
    await user.type(input, "Can you do 1200?");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    expect(
      await screen.findByText(
        "Can't reach the marketplace. Check your connection and try again.",
      ),
    ).toBeTruthy();
    // The failed bubble keeps its retry affordance.
    expect(screen.getByText("Not sent. Tap to retry.")).toBeTruthy();
  });
});

// 18-04 restyle (D-10): the own-message 2px accent left-border marker. It
// rides the own-bubble class on firm AND optimistic sends and STAYS on failed
// sends (the destructive retry ring + "Not sent. Tap to retry." remain the
// failure signal — the marker is the own-ness marker, not a state marker;
// Pitfall 8's collision resolution). Counterpart bubbles carry neither
// marker class.
describe("ChatRoomPage — the own-bubble marker (D-10, 18-04)", () => {
  const markerHandlers = (messages: RouteHandler) => ({
    "GET /api/chats/room-1": () => jsonRes(ROOM_DETAIL),
    "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
    "GET /api/chats/room-1/messages": messages,
  });

  function expectMarker(bubble: HTMLElement): void {
    expect(bubble.className).toContain("border-l-2");
    expect(bubble.className).toContain("border-l-primary");
  }

  it("firm own bubbles carry the marker; counterpart bubbles carry neither marker class", async () => {
    mount(
      markerHandlers(() =>
        jsonRes(page([ownText(), counterpartText({ id: "m-c-1" })])),
      ),
    );
    const own = await screen.findByText("Can you do 1200?");
    expectMarker(own);
    const counterpart = screen.getByText("Is this still available?");
    expect(counterpart.className).not.toContain("border-l-2");
    expect(counterpart.className).not.toContain("border-l-primary");
    expect(counterpart.className).toContain("bg-card");
    expect(counterpart.className).toContain("ring-1");
  });

  it("optimistic own bubbles carry the marker and failed sends KEEP it under the retry ring", async () => {
    const postQueue: Array<(res: Response) => void> = [];
    mountRoomWithFetch(
      makeFetch({
        "GET /api/chats/room-1": () => jsonRes(ROOM_DETAIL),
        "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
        "GET /api/chats/room-1/messages": () => jsonRes(page([])),
        "POST /api/chats/room-1/messages": () =>
          new Promise<Response>((resolve) => {
            postQueue.push(resolve);
          }),
      }),
    );
    const user = userEvent.setup();
    const input = screen.getByRole("textbox", { name: "Message" });
    await user.type(input, "Can you do 1200?");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    const optimistic = await screen.findByText("Can you do 1200?");
    expectMarker(optimistic);
    postQueue[0]?.(
      jsonRes({ error: { code: "INTERNAL", message: "boom" } }, 500),
    );
    await waitFor(() => {
      expect(screen.getByText("Can you do 1200?").className).toContain(
        "ring-destructive",
      );
    });
    // The failed send keeps the marker alongside the retry ring + copy.
    expectMarker(screen.getByText("Can you do 1200?"));
    expect(screen.getByText("Not sent. Tap to retry.")).toBeTruthy();
  });
});

describe("ChatRoomPage — live fan-in through the bridge (CHAT-02)", () => {
  it("appends a validated counterpart message live without a refetch, dedupes an echo by server id, and drops garbage", async () => {
    const { fetchMock } = mount({
      "GET /api/chats/room-1": () => jsonRes(ROOM_DETAIL),
      "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
      "GET /api/chats/room-1/messages": () => jsonRes(page([])),
    });
    await screen.findByText("No messages yet — start the conversation below.");
    const historyCalls = () =>
      fetchMock.mock.calls.filter(([input]) =>
        String(input).startsWith("/api/chats/room-1/messages"),
      ).length;

    // A malformed fan-out payload never touches a cache (T-05-15).
    fakeSocket.receive("message:new", { garbage: true });
    expect(screen.queryByText("Injected?")).toBeNull();

    // The validated counterpart message appends live — zero extra REST calls.
    fakeSocket.receive(
      "message:new",
      counterpartText({ id: "srv-live", body: "Yes — 1300 final" }),
    );
    expect(await screen.findByText("Yes — 1300 final")).toBeTruthy();
    expect(historyCalls()).toBe(1);

    // The duplicate echo of the SAME server id does not double-append.
    fakeSocket.receive(
      "message:new",
      counterpartText({ id: "srv-live", body: "Yes — 1300 final" }),
    );
    expect(screen.getAllByText("Yes — 1300 final").length).toBe(1);
    expect(historyCalls()).toBe(1);
  });

  it("fires markSeen once per room open (the D-13 re-arm)", async () => {
    const { fetchMock } = mount({
      "GET /api/chats/room-1": () => jsonRes(ROOM_DETAIL),
      "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
      "GET /api/chats/room-1/messages": () => jsonRes(page([])),
    });
    await screen.findByText("No messages yet — start the conversation below.");
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input) === "/api/chats/room-1/seen" &&
            (init as RequestInit | undefined)?.method === "POST",
        ),
      ).toBe(true);
    });
  });
});

// --- Offers UI (CHAT-03, 05-07 Task 3) ------------------------------------------

/** An OFFER-message fixture: viewer "u1" is the recipient when the counterpart
 * ("user-2") authors it; the seller's counter flow flips the roles. */
function offerMsg({
  id = "m-offer-1",
  senderId = "user-2",
  status = "PENDING",
  amount = 120000,
  offerId = "offer-1",
}: {
  id?: string;
  senderId?: string;
  status?: "PENDING" | "ACCEPTED" | "DECLINED" | "COUNTERED" | "SUPERSEDED";
  amount?: number;
  offerId?: string;
} = {}): Message {
  const now = new Date(Date.now() - 60_000).toISOString();
  return {
    id,
    roomId: "room-1",
    createdAt: now,
    kind: "OFFER",
    senderId,
    body: null,
    offer: {
      id: offerId,
      roomId: "room-1",
      authorId: senderId,
      amount,
      status,
      createdAt: now,
    },
  } as Message;
}

const RESERVED_ROOM_DETAIL = {
  ...ROOM_DETAIL,
  listing: { ...ROOM_DETAIL.listing, status: "RESERVED" },
};

function offerRoomHandlers(
  messages: RouteHandler,
  room: RouteHandler = () => jsonRes(ROOM_DETAIL),
): Record<string, RouteHandler> {
  return {
    "GET /api/chats/room-1": room,
    "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
    "GET /api/chats/room-1/messages": messages,
  };
}

describe("ChatRoomPage — Make-an-Offer affordance (D-09/D-04/E8)", () => {
  it("labels the affordance adaptively: 'Make an offer' with no live offer or an OWN live offer, 'Counter offer' while the other party's live offer is pending", async () => {
    const first = mount(offerRoomHandlers(() => jsonRes(page([]))));
    expect(
      await screen.findByRole("button", { name: "Make an offer" }),
    ).toBeTruthy();
    first.unmount();

    mount(
      offerRoomHandlers(() => jsonRes(page([offerMsg({ senderId: "u1" })]))),
    );
    // The viewer's own pending offer: a new number supersedes it (D-07) —
    // the label stays the plain Make-an-offer language.
    expect(
      await screen.findByRole("button", { name: "Make an offer" }),
    ).toBeTruthy();
    cleanup();
    vi.clearAllMocks();
    fakeSocket.receive("disconnect");

    mount(offerRoomHandlers(() => jsonRes(page([offerMsg()]))));
    // The other party's live offer: the same dialog opens under D-05's
    // "Counter offer" language.
    expect(
      await screen.findByRole("button", { name: "Counter offer" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Make an offer" })).toBeNull();
  });

  it("hides the affordance AND the card actions when the listing is not AVAILABLE (D-04 — both parties)", async () => {
    mount(
      offerRoomHandlers(
        () => jsonRes(page([offerMsg()])),
        () => jsonRes(RESERVED_ROOM_DETAIL),
      ),
    );
    expect(await screen.findByText("Riya Seller offered")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /offer/i })).toBeNull();
    // The stale pending offer's card degrades to the chip-only read.
    expect(screen.getByText("Pending")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Counter" })).toBeNull();
  });

  it("hides the affordance while an offer mutation is pending and flips every action into the gated state (E8/E9)", async () => {
    const acceptPost = deferred();
    let messageCalls = 0;
    mount({
      ...offerRoomHandlers(() => {
        messageCalls += 1;
        return jsonRes(
          page([
            offerMsg({ status: messageCalls === 1 ? "PENDING" : "ACCEPTED" }),
          ]),
        );
      }),
      "POST /api/chats/room-1/offers/offer-1/accept": () => acceptPost.promise,
    });
    const user = userEvent.setup();
    // The live offer belongs to the other party — the affordance reads
    // "Counter offer" while it is pending.
    expect(
      await screen.findByRole("button", { name: "Counter offer" }),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Accept" }));
    await user.click(
      await screen.findByRole("button", { name: "Accept offer" }),
    );
    // While the accept POST runs: the affordance is GONE and BOTH busy
    // "Accepting…" buttons (the dialog's confirm AND the card's gated action
    // behind it) are disabled — double-accept impossible.
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: "Counter offer" }),
      ).toBeNull();
    });
    // (The card sits behind the dialog's aria-hidden backdrop, so the busy
    // labels are matched by text, not role.)
    const busyLabels = screen.getAllByText("Accepting…");
    expect(busyLabels.length).toBe(2);
    for (const label of busyLabels) {
      expect(
        (label.closest("button") as HTMLButtonElement | null)?.disabled,
      ).toBe(true);
    }
    acceptPost.release(jsonRes({ ok: true }));
    // Resolution: dialog closes, the invalidated refetch re-renders server truth.
    expect(await screen.findByText("Accepted")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Accepting…" })).toBeNull();
  });
});

describe("ChatRoomPage — offer amount dialog (E8)", () => {
  function greenOfferPost(
    log: Array<{ body: string }>,
  ): Record<string, RouteHandler> {
    return {
      ...offerRoomHandlers(() => jsonRes(page([]))),
      "POST /api/chats/room-1/offers": (_input, init) => {
        log.push({ body: String(init?.body ?? "") });
        return jsonRes(offerMsg({ senderId: "u1" }), 201);
      },
    };
  }

  it("opens empty, rejects an empty or sub-₹1 submit inline (dialog stays open), then posts integer paise and closes on success", async () => {
    const posts: Array<{ body: string }> = [];
    mount(greenOfferPost(posts));
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Make an offer" }),
    );
    const input = screen.getByLabelText("Your offer") as HTMLInputElement;
    expect(input.value).toBe("");
    // Empty submit: the inline 14px destructive validation, no dead submit.
    await user.click(screen.getByRole("button", { name: "Send offer" }));
    expect(
      await screen.findByText("Enter an amount of at least ₹1."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send offer" })).toBeTruthy();
    // Sub-₹1: the same inline rejection.
    await user.type(input, "0.5");
    await user.click(screen.getByRole("button", { name: "Send offer" }));
    expect(screen.getByText("Enter an amount of at least ₹1.")).toBeTruthy();
    // Valid amount: rupees → integer paise on the wire.
    await user.clear(input);
    await user.type(input, "1200");
    await user.click(screen.getByRole("button", { name: "Send offer" }));
    await waitFor(() => expect(posts.length).toBe(1));
    expect(JSON.parse(posts[0]?.body ?? "{}")).toEqual({ amount: 120000 });
    // Success closes the dialog.
    await waitFor(() => {
      expect(screen.queryByLabelText("Your offer")).toBeNull();
    });
  });

  it("shows the busy 'Sending…' submit while the POST runs, then a 429 INSIDE the dialog with the amount preserved", async () => {
    const offerPost = deferred();
    mount({
      ...offerRoomHandlers(() => jsonRes(page([]))),
      "POST /api/chats/room-1/offers": () => offerPost.promise,
    });
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Make an offer" }),
    );
    await user.type(screen.getByLabelText("Your offer"), "1200");
    await user.click(screen.getByRole("button", { name: "Send offer" }));
    const busy = (await screen.findByRole("button", {
      name: "Sending…",
    })) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    offerPost.release(
      jsonRes({ error: { code: "RATE_LIMITED", message: "slow down" } }, 429),
    );
    // The 429 mounts the fixed offer copy inside the dialog; the dialog stays
    // open and the entered amount is preserved.
    expect(
      await screen.findByText(
        "You're sending offers too quickly. Try again in a moment.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Your offer")).not.toBeNull();
    expect(
      (screen.getByLabelText("Your offer") as HTMLInputElement).value,
    ).toBe("1200");
    expect(screen.getByRole("button", { name: "Keep typing" })).toBeTruthy();
  });

  it("mounts the standard network copy inside the dialog for a thrown fetch", async () => {
    mount({
      ...offerRoomHandlers(() => jsonRes(page([]))),
      "POST /api/chats/room-1/offers": () => {
        throw new TypeError("Failed to fetch");
      },
    });
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Make an offer" }),
    );
    await user.type(screen.getByLabelText("Your offer"), "900");
    await user.click(screen.getByRole("button", { name: "Send offer" }));
    expect(
      await screen.findByText(
        "Can't reach the marketplace. Check your connection and try again.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Your offer")).not.toBeNull();
  });
});

describe("ChatRoomPage — accept confirm (E9, the phase's only confirmation)", () => {
  it("opens with the verbatim copy and takes NO action on 'Not yet'", async () => {
    const acceptCalls = vi.fn();
    mount({
      ...offerRoomHandlers(() => jsonRes(page([offerMsg({ amount: 150000 })]))),
      "POST /api/chats/room-1/offers/offer-1/accept": () => {
        acceptCalls();
        return jsonRes({ ok: true });
      },
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Accept" }));
    expect(await screen.findByText("Accept ₹1,500 offer?")).toBeTruthy();
    // The body interpolates {title} (two-line clamp) and {name} (truncate)
    // inside their spans; the connecting sentence is the description's own
    // direct text (getByText reads direct text nodes — the regexes match it).
    expect(screen.getByText(/will be marked reserved for/)).toBeTruthy();
    expect(
      screen.getByText(/Other pending offers will be declined\./),
    ).toBeTruthy();
    expect(screen.getByText("“Hero Sprint pro cycle”")).toBeTruthy();
    const titleSpan = screen.getByText(
      "“Hero Sprint pro cycle”",
    ) as HTMLElement;
    expect(titleSpan.className).toContain("line-clamp-2");
    // {name} renders in the dialog too (the header carries the same name).
    expect(screen.getAllByText("Riya Seller").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole("button", { name: "Not yet" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Not yet" }));
    await waitFor(() => {
      expect(screen.queryByText("Accept ₹1,500 offer?")).toBeNull();
    });
    expect(acceptCalls).not.toHaveBeenCalled();
  });

  it("on a 409 accept: the server message lands verbatim in the room alert, the dialog closes, and the invalidated refetch re-renders the chip — never an optimistic flip", async () => {
    let messageCalls = 0;
    mount({
      ...offerRoomHandlers(() => {
        messageCalls += 1;
        return jsonRes(
          page([
            offerMsg({ status: messageCalls === 1 ? "PENDING" : "DECLINED" }),
          ]),
        );
      }),
      "POST /api/chats/room-1/offers/offer-1/accept": () =>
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
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Accept" }));
    await user.click(
      await screen.findByRole("button", { name: "Accept offer" }),
    );
    // Verbatim server message in the room-level alert (E7).
    expect(
      await screen.findByText(
        "That didn't go through — the listing is currently reserved.",
      ),
    ).toBeTruthy();
    // The dialog closed on the failed resolution (E9).
    expect(screen.queryByText("Accept ₹1,200 offer?")).toBeNull();
    // The SAME-error invalidation refetched the messages cache; the chip now
    // renders the SERVER's truth (the only two states this card ever showed
    // are the two fixture states — no client-side flip exists).
    expect(await screen.findByText("Declined")).toBeTruthy();
    expect(messageCalls).toBeGreaterThanOrEqual(2);
  });

  it("renders the fallback copy when the 409 body is not the shared shape, and still self-corrects", async () => {
    let messageCalls = 0;
    mount({
      ...offerRoomHandlers(() => {
        messageCalls += 1;
        return jsonRes(
          page([
            offerMsg({ status: messageCalls === 1 ? "PENDING" : "DECLINED" }),
          ]),
        );
      }),
      "POST /api/chats/room-1/offers/offer-1/accept": () =>
        new Response("<html>gateway</html>", {
          status: 502,
          headers: { "Content-Type": "text/html" },
        }),
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Accept" }));
    await user.click(
      await screen.findByRole("button", { name: "Accept offer" }),
    );
    expect(
      await screen.findByText(
        "That didn't go through — the offer or listing just changed.",
      ),
    ).toBeTruthy();
    expect(await screen.findByText("Declined")).toBeTruthy();
  });
});

describe("ChatRoomPage — decline + counter (no confirmation, server-truth re-render)", () => {
  it("declines directly with NO confirmation dialog and flips the chip via the invalidated refetch", async () => {
    let messageCalls = 0;
    let declineCalled = 0;
    mount({
      ...offerRoomHandlers(() => {
        messageCalls += 1;
        return jsonRes(
          page([
            offerMsg({ status: messageCalls === 1 ? "PENDING" : "DECLINED" }),
          ]),
        );
      }),
      "POST /api/chats/room-1/offers/offer-1/decline": () => {
        declineCalled += 1;
        return jsonRes({ ok: true });
      },
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Decline" }));
    // Recoverable move — the POST fires immediately, no confirm step.
    await waitFor(() => expect(declineCalled).toBe(1));
    expect(await screen.findByText("Declined")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Not yet" })).toBeNull();
  });

  it("mounts the room-level alert on a declined-offer conflict (server message verbatim) with the card still mounted", async () => {
    mount({
      ...offerRoomHandlers(() => jsonRes(page([offerMsg()]))),
      "POST /api/chats/room-1/offers/offer-1/decline": () =>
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
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Decline" }));
    expect(
      await screen.findByText(
        "That didn't go through — the listing is currently reserved.",
      ),
    ).toBeTruthy();
    // The card stays mounted (E7) with its live chip + actions.
    expect(screen.getByText("Riya Seller offered")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Accept" })).toBeTruthy();
  });

  it("routes a card's Counter tap through the SAME amount dialog under the 'Counter offer' title", async () => {
    const posts: Array<{ body: string }> = [];
    mount({
      ...offerRoomHandlers(() => jsonRes(page([offerMsg()]))),
      "POST /api/chats/room-1/offers": (_input, init) => {
        posts.push({ body: String(init?.body ?? "") });
        return jsonRes(
          offerMsg({ id: "m-offer-2", offerId: "offer-2", senderId: "u1" }),
          201,
        );
      },
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Counter" }));
    // The dialog title is the D-05 counter language.
    expect(
      await screen.findByRole("heading", { name: "Counter offer" }),
    ).toBeTruthy();
    await user.type(screen.getByLabelText("Your offer"), "1100");
    await user.click(screen.getByRole("button", { name: "Send offer" }));
    await waitFor(() => expect(posts.length).toBe(1));
    expect(JSON.parse(posts[0]?.body ?? "{}")).toEqual({ amount: 110000 });
    await waitFor(() => {
      expect(screen.queryByLabelText("Your offer")).toBeNull();
    });
  });
});

// ---------------------------------------------------------------------------
// 06-04 S-report room controls (SAFE-01 client half): the icon-only Flag
// report control + the ShieldCheck Safety button — chrome-level beside the
// back button in BOTH header branches, the counterpart USER target through
// the shared ReportDialog, and the server-truth "Reported" disabled title.
// ---------------------------------------------------------------------------

describe("ChatRoomPage — S-report room controls (06-04)", () => {
  const baseRoomHandlers = {
    "GET /api/chats/room-1": () => jsonRes(ROOM_DETAIL),
    "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
    "GET /api/chats/room-1/messages": () => jsonRes(page([])),
  };

  it("renders the Flag control + ShieldCheck Safety button beside the back button in the loaded branch", async () => {
    const { container } = mount(baseRoomHandlers);
    const flag = await screen.findByRole("button", {
      name: "Report Riya Seller",
    });
    expect(flag.querySelector("svg.lucide-flag")).not.toBeNull();
    const shield = screen.getByRole("button", { name: "Safety tips" });
    expect(shield.querySelector("svg.lucide-shield-check")).not.toBeNull();
    // Chrome-level: both live in the header beside the back button.
    const header = container.querySelector("header");
    expect(
      header?.contains(screen.getByRole("button", { name: "Back to chats" })),
    ).toBe(true);
    expect(header?.contains(flag)).toBe(true);
    expect(header?.contains(shield)).toBe(true);
    // The Safety button is a plain link-equivalent to /safety.
    await userEvent.click(shield);
    expect(await screen.findByText("safety-probe")).toBeTruthy();
  });

  it("renders both chrome controls in the pending header branch (Flag disabled until the room arrives)", async () => {
    const pending = deferred();
    mount({
      "GET /api/chats/room-1": () => pending.promise,
      "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
      "GET /api/chats/room-1/messages": () => jsonRes(page([])),
    });
    // Both branches carry the chrome; the Student fallback names the flag
    // while the counterpart identity is still in flight.
    expect(screen.getByRole("button", { name: "Report Student" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Safety tips" })).toBeTruthy();
    expect(
      (
        screen.getByRole("button", {
          name: "Report Student",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    pending.release(jsonRes(ROOM_DETAIL));
    await screen.findByText("Riya Seller");
    expect(
      screen.getByRole("button", { name: "Report Riya Seller" }),
    ).toBeTruthy();
    expect(
      (
        screen.getByRole("button", {
          name: "Report Riya Seller",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("opens the shared report dialog on the counterpart USER target and submits it", async () => {
    const { fetchMock } = mount({
      ...baseRoomHandlers,
      "GET /api/reports/state?targetType=USER&targetId=user-2": () =>
        jsonRes({ open: false }),
      "POST /api/reports": () => jsonRes({ ok: true }),
    });
    await screen.findByText("Riya Seller");
    await userEvent.click(
      screen.getByRole("button", { name: "Report Riya Seller" }),
    );
    // The shared composition: the caller-composed title + the chip row.
    expect(screen.getByText("Report Riya Seller")).toBeTruthy();
    expect(screen.getByText("Reason")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Spam" }));
    await userEvent.click(
      screen.getByRole("button", { name: "Submit report" }),
    );
    expect(
      await screen.findByText(
        "Thanks — our moderators will review this report.",
      ),
    ).toBeTruthy();
    const post = fetchMock.mock.calls.find(
      ([input, init]) =>
        String(input) === "/api/reports" && init?.method === "POST",
    );
    expect(post).toBeTruthy();
    expect(JSON.parse(String(post![1]?.body))).toEqual({
      targetType: "USER",
      targetId: "user-2",
      reason: "SPAM",
      detail: undefined,
    });
  });

  it("renders the Flag control disabled with title 'Reported' while the viewer's open USER-report exists", async () => {
    mount({
      ...baseRoomHandlers,
      "GET /api/reports/state?targetType=USER&targetId=user-2": () =>
        jsonRes({ open: true }),
    });
    await screen.findByText("Riya Seller");
    const flag = (await screen.findByRole("button", {
      name: "Report Riya Seller",
    })) as HTMLButtonElement;
    await waitFor(() => expect(flag.disabled).toBe(true));
    expect(flag.getAttribute("title")).toBe("Reported");
    // The room surface never blocks — the composer stays usable.
    expect(screen.getByRole("textbox", { name: "Message" })).toBeTruthy();
  });
});

// WR-03 sweep re-houses (19-05, STATES-02): the room joins the five-surface
// page-scope error set — RoomError re-houses into ErrorState (data-slot=
// "error-state", split cause/next-step copy, ONE default-variant "Try again";
// the destructive Alert container retires) and the MessageList history-failure
// Alert STAYS but splits its copy two-tone with EXPLICIT inks on BOTH spans
// (the destructive variant forces text-destructive onto the description
// subtree — alert.tsx:14-17 — so neither span can rely on inheritance).
// Heading pins assert scalar textContent via raw querySelector (the 17-02
// lesson: bare AssertionError, TAP-parseable RED evidence). NETWORK_ERROR_COPY
// stays defined as the WR-03 sentinel — the composer alert and offer-dialog
// fallback keep rendering it byte-stably, and the sentinel comparison routes a
// server message equal to the combined constant to the fixed cause.
describe("ChatRoomPage — WR-03 sweep re-houses (19-05, STATES-02)", () => {
  const CAUSE = "Can't reach the marketplace";
  const NEXT_STEP = "Check your connection and try again.";
  const COMBINED =
    "Can't reach the marketplace. Check your connection and try again.";

  it("re-houses the room failure into the ErrorState geometry — one default Try again, the destructive Alert gone, header functional above", async () => {
    const { container } = mount({
      // The sentinel-routed failure: the parsed server message EQUALS the
      // combined constant, so the WR-03 sentinel comparison routes the fixed
      // cause into the heading slot (the derivation idiom the hub/admin
      // re-houses carry).
      "GET /api/chats/room-1": () =>
        jsonRes({ error: { code: "INTERNAL", message: COMBINED } }, 500),
      "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
      "GET /api/chats/room-1/messages": () => jsonRes(page([])),
    });
    // Wait on the element that renders in BOTH phases (the room failure's Try
    // again — the Alert's today, the ErrorState's after the re-house) so the
    // timed-out-waitFor prettyDOM dump never enters RED evidence (17-02); the
    // seam + copy pins below stay bare scalar assertions.
    await screen.findByRole("button", { name: "Try again" });
    const errorState = container.querySelector('[data-slot="error-state"]');
    expect(errorState).not.toBeNull();
    expect(errorState?.querySelector("h2")?.textContent).toBe(CAUSE);
    expect(errorState?.querySelector("p")?.textContent).toBe(NEXT_STEP);
    const buttons = container.querySelectorAll("button");
    const tryAgain = [...buttons].filter((b) => b.textContent === "Try again");
    expect(tryAgain.length).toBe(1);
    // DEFAULT variant — the accent fill rides the class list (the outline sm
    // Alert styling retired with the container, the P18 hub precedent).
    expect(tryAgain[0]?.className).toContain("bg-primary");
    // The destructive Alert container that was RoomError is gone.
    expect(container.querySelector('[data-slot="alert"]')).toBeNull();
    // The room header stays functional above the error — back is reachable.
    expect(screen.getByRole("button", { name: "Back to chats" })).toBeTruthy();
    // No partial room renders from the failed fetch.
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
  });

  it("renders a parsed server message verbatim in the heading slot — API codes never headline", async () => {
    const { container } = mount({
      // A 403 AdminApiError-style message on the room fetch: the parsed
      // message rides the heading VERBATIM (WR-03); the code never does.
      "GET /api/chats/room-1": () =>
        jsonRes(
          {
            error: {
              code: "FORBIDDEN",
              message: "This chat is restricted by a moderator action",
            },
          },
          403,
        ),
      "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
      "GET /api/chats/room-1/messages": () => jsonRes(page([])),
    });
    // Same both-phase wait discipline as the re-house pin above.
    await screen.findByRole("button", { name: "Try again" });
    const errorState = container.querySelector('[data-slot="error-state"]');
    expect(errorState).not.toBeNull();
    expect(errorState?.querySelector("h2")?.textContent).toBe(
      "This chat is restricted by a moderator action",
    );
    // The fixed cause and the API code never headline.
    expect(screen.queryByText(CAUSE)).toBeNull();
    expect(screen.queryByText("FORBIDDEN")).toBeNull();
    expect(errorState?.querySelector("p")?.textContent).toBe(NEXT_STEP);
  });

  it("splits the history-failure Alert copy two-tone — cause span text-foreground, next-step span text-muted-foreground, outline sm Try again unchanged", async () => {
    const { container } = mount({
      "GET /api/chats/room-1": () => jsonRes(ROOM_DETAIL),
      "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
      "GET /api/chats/room-1/messages": () =>
        jsonRes({ error: { code: "INTERNAL", message: "boom" } }, 500),
    });
    // The destructive Alert STAYS (row/panel scope inside the list).
    const desc = await waitFor(() => {
      const node = container.querySelector('[data-slot="alert-description"]');
      expect(node).not.toBeNull();
      return node;
    });
    const spans = [...(desc?.querySelectorAll("span") ?? [])];
    const cause = spans.find((s) => s.className.includes("text-foreground"));
    const next = spans.find((s) =>
      s.className.includes("text-muted-foreground"),
    );
    // BOTH inks explicit (Pitfall 2 — the destructive variant forces
    // text-destructive on the description subtree; a plain cause span would
    // inherit destructive red). The next-step pin runs FIRST so the RED
    // failure's assertion message stays apostrophe-free — vitest's TAP
    // stringifier escapes an apostrophe as \' inside the YAML diagnostic,
    // which is an invalid YAML escape and turns the whole block into
    // non-TAP data for the strict RED evidence parser (observed this run).
    expect(next?.textContent).toBe(NEXT_STEP);
    expect(next?.className).toContain("text-muted-foreground");
    expect(cause?.textContent).toBe(CAUSE);
    expect(cause?.className).toContain("text-foreground");
    // The outline sm Try again rides unchanged.
    const tryAgain = desc?.querySelector("button");
    expect(tryAgain?.textContent).toBe("Try again");
    expect(tryAgain?.className).not.toContain("bg-primary");
    expect(tryAgain?.className).toContain("shrink-0");
  });

  // The WR-03 sentinel's two row/panel render slots stay byte-stable by their
  // EXISTING pins: "mounts the standard network copy for a thrown fetch" (the
  // E6 composer network alert) and "mounts the standard network copy inside
  // the dialog for a thrown fetch" (the E8 offer-dialog fallback) assert the
  // combined NETWORK_ERROR_COPY verbatim and are untouched by this sweep.
});

// 20-02 Task 1 (MOTION-02): the accept-confirm and offer-amount popup+backdrop
// pairs carry the locked enter/exit recipe — fade + 8px rise in at
// --motion-enter, faster fade + sink out at --motion-exit. jsdom performs no
// layout — the class list IS the contract. Additive pins; zero existing
// assertions touched.
function popupOf(from: HTMLElement): Element | null {
  let el: Element | null = from;
  while (el && !(el.className as string).includes("data-open:animate-in")) {
    el = el.parentElement;
  }
  return el;
}

function expectPairChoreography(
  popup: Element | null,
  backdrop: Element | null,
) {
  const popupClasses = (popup?.className as string) ?? "";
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
  const backdropClasses = (backdrop?.className as string) ?? "";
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
}

describe("ChatRoomPage — MOTION-02 dialog choreography (20-02)", () => {
  it("the accept-confirm pair carries the locked enter/exit recipe", async () => {
    mount(offerRoomHandlers(() => jsonRes(page([offerMsg()]))));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Accept" }));
    const confirm = await screen.findByRole("button", { name: "Accept offer" });
    expectPairChoreography(
      popupOf(confirm),
      document.querySelector(`[class*="${["bg", "-black/50"].join("")}"]`),
    );
  });

  it("the offer-amount pair carries the locked enter/exit recipe", async () => {
    mount(offerRoomHandlers(() => jsonRes(page([]))));
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Make an offer" }),
    );
    const input = await screen.findByLabelText("Your offer");
    expectPairChoreography(
      popupOf(input),
      document.querySelector(`[class*="${["bg", "-black/50"].join("")}"]`),
    );
  });
});

// 20-03 Task 2 (MOTION-04): the offer-amount send button carries aria-busy
// while the POST runs and omits it at rest. Additive case.
describe("ChatRoomPage — MOTION-04 offer-send aria-busy (20-03)", () => {
  it("the send button carries aria-busy while sending and omits it at rest", async () => {
    mount({
      ...offerRoomHandlers(() => jsonRes(page([]))),
      "POST /api/chats/room-1/offers": () => new Promise<Response>(() => {}),
    });
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Make an offer" }),
    );
    const send = screen.getByRole("button", { name: "Send offer" });
    expect(send.hasAttribute("aria-busy")).toBe(false);
    await user.type(screen.getByLabelText("Your offer"), "1200");
    await user.click(send);
    const busy = screen.getByRole("button", { name: "Sending…" });
    expect(busy.getAttribute("aria-busy")).toBe("true");
  });
});

// 19-06 G-19-6: dynamic height inside AppShell flex-col so OfflineBanner
// shrinks the room instead of pushing Composer off-screen.
describe("ChatRoomPage — G-19-6 dynamic room height (19-06)", () => {
  it("carries data-slot='chat-room' with min-h-0 and flex-1 on <main> instead of hardcoded 100vh", async () => {
    mount(offerRoomHandlers(() => jsonRes(page([]))));
    const main = await screen.findByRole("main");
    expect(main.getAttribute("data-slot")).toBe("chat-room");
    expect(main.className).toContain("min-h-0");
    expect(main.className).toContain("flex-1");
    expect(main.className).not.toContain("h-[calc(100vh-3.5rem)]");
  });
});
