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

type RouteHandler = () => Response | Promise<Response>;

/** Fetch mock keyed "METHOD /path" (full URL incl. query); unrouted -> 404. */
function makeFetch(handlers: Record<string, RouteHandler>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${(init?.method ?? "GET").toUpperCase()} ${String(input)}`;
    const handler = handlers[key];
    if (handler) return handler();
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
    expect(screen.getByText("₹1,500")).toBeTruthy();
    expect(screen.getByText("Available")).toBeTruthy();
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

  it("mounts the destructive Alert + Try again on room failure with the back button functional above", async () => {
    mount({
      "GET /api/chats/room-1": () =>
        jsonRes({ error: { code: "INTERNAL", message: "boom" } }, 500),
      "POST /api/chats/room-1/seen": () => jsonRes({ ok: true }),
      "GET /api/chats/room-1/messages": () => jsonRes(page([])),
    });
    expect(
      await screen.findByText(
        "Can't reach the marketplace. Check your connection and try again.",
      ),
    ).toBeTruthy();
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

  it("mounts the destructive Alert + Try again on history failure; retry re-fires the query", async () => {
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
    expect(
      await screen.findByText(
        "Can't reach the marketplace. Check your connection and try again.",
      ),
    ).toBeTruthy();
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
