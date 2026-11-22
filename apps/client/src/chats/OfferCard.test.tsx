import type { Message } from "@lnm/shared";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderListings } from "../test/listings-ui";
import { OfferCard, type PendingOfferAction } from "./OfferCard";

// Offer card suite (05-07 Task 3): the S8 state matrix asserted through exact
// class lists (jsdom has no layout — the class list IS the contract):
// recipient actions vs author waiting line vs resolved silence, the chip
// treatments from OFFER_STATE_LABELS, the D-04 AVAILABLE gate, and the
// room-wide pending gate (every action disabled, the in-flight one carrying
// Loader2 + its busy label — double-accept impossible).

const VIEWER = "u1";
const COUNTERPART_NAME = "Riya Seller";

function offerMessage(
  overrides: Partial<Extract<Message, { kind: "OFFER" }>> = {},
): Extract<Message, { kind: "OFFER" }> {
  return {
    id: "m-offer-1",
    roomId: "room-1",
    createdAt: new Date(Date.now() - 60_000).toISOString(),
    kind: "OFFER",
    senderId: "user-2", // the counterpart authors it by default
    body: null,
    offer: {
      id: "offer-1",
      roomId: "room-1",
      authorId: "user-2",
      amount: 120000,
      status: "PENDING",
      createdAt: new Date(Date.now() - 60_000).toISOString(),
    },
    ...overrides,
  } as Extract<Message, { kind: "OFFER" }>;
}

interface RenderOptions {
  senderId?: string;
  status?: "PENDING" | "ACCEPTED" | "DECLINED" | "COUNTERED" | "SUPERSEDED";
  listingStatus?: "AVAILABLE" | "RESERVED" | "SOLD" | "ARCHIVED" | null;
  offerPending?: boolean;
  pendingAction?: PendingOfferAction | null;
  onAccept?: (offerId: string) => void;
  onDecline?: (offerId: string) => void;
  onCounter?: (offerId: string) => void;
}

function renderCard({
  senderId = "user-2",
  status = "PENDING",
  listingStatus = "AVAILABLE",
  offerPending = false,
  pendingAction = null,
  onAccept = vi.fn(),
  onDecline = vi.fn(),
  onCounter = vi.fn(),
}: RenderOptions = {}) {
  return renderListings(
    <OfferCard
      message={offerMessage({
        senderId,
        offer: {
          id: "offer-1",
          roomId: "room-1",
          authorId: senderId,
          amount: 120000,
          status,
          createdAt: new Date(Date.now() - 60_000).toISOString(),
        },
      })}
      myUserId={VIEWER}
      counterpartName={COUNTERPART_NAME}
      listingStatus={listingStatus}
      offerPending={offerPending}
      pendingAction={pendingAction}
      onAccept={onAccept}
      onDecline={onDecline}
      onCounter={onCounter}
    />,
  );
}

afterEach(cleanup);

describe("OfferCard — card anatomy", () => {
  it("renders the framing line, en-IN amount, and chip for a counterpart offer", () => {
    renderCard();
    expect(screen.getByText(`${COUNTERPART_NAME} offered`)).toBeTruthy();
    // 120000 paise = ₹1,200 en-IN grouped; the mono figures-rule amount
    // classes (18-04 re-voice — Fraunces retires from figures).
    const amount = screen.getByText("₹1,200");
    expect(amount).toBeTruthy();
    expect(amount.className).toContain("font-mono");
    expect(amount.className).toContain("text-xl");
    expect(amount.className).toContain("font-semibold");
    expect(amount.className).toContain("tabular-nums");
    expect(amount.className).toContain("tracking-[-0.02em]");
    expect(amount.className).not.toContain("font-heading");
    // Card block: the bubble-styled classes + max-w.
    const card = screen.getByText("₹1,200").parentElement as HTMLElement;
    expect(card.className).toContain("bg-card");
    expect(card.className).toContain("ring-1");
    expect(card.className).toContain("rounded-xl");
    expect(card.className).toContain("px-3");
    expect(card.className).toContain("py-2");
    expect(card.className).toContain("max-w-[75%]");
  });

  it("frames an own offer as 'You offered'", () => {
    renderCard({ senderId: VIEWER });
    expect(screen.getByText("You offered")).toBeTruthy();
    expect(screen.queryByText(`${COUNTERPART_NAME} offered`)).toBeNull();
  });
});

describe("OfferCard — state matrix (S8 table)", () => {
  it("recipient of a PENDING offer on an AVAILABLE listing sees the action row: Accept default sm, Decline/Counter outline sm, flex-wrap gap-2", () => {
    const onAccept = vi.fn();
    const onDecline = vi.fn();
    const onCounter = vi.fn();
    renderCard({ onAccept, onDecline, onCounter });

    const accept = screen.getByRole("button", { name: "Accept" });
    const decline = screen.getByRole("button", { name: "Decline" });
    const counter = screen.getByRole("button", { name: "Counter" });
    // Exact variant/size classes (jsdom has no layout).
    expect(accept.className).toContain("bg-primary"); // default variant
    expect(accept.className).toContain("h-7"); // sm
    expect(decline.className).toContain("bg-background"); // outline variant
    expect(decline.className).toContain("h-7");
    expect(counter.className).toContain("bg-background");
    expect(counter.className).toContain("h-7");
    // The action row is flex-wrap gap-2.
    const row = accept.parentElement as HTMLElement;
    expect(row.className).toContain("flex-wrap");
    expect(row.className).toContain("gap-2");
    // Chip: the stamp signature — PENDING rides neutral foreground ink
    // (18-04 re-voice; no fill, no outline border, never the muted ink).
    const chip = screen.getByText("Pending");
    expect(chip.className).toContain("rounded-xs");
    expect(chip.className).toContain("border-current");
    expect(chip.className).not.toContain("bg-foreground");
    expect(chip.className).not.toContain("text-muted-foreground");
    expect(chip.className).not.toContain("border-border");
    // No waiting line for the recipient.
    expect(screen.queryByText(/Waiting for/)).toBeNull();
    // Taps dispatch the offer id to the right callback.
    accept.click();
    decline.click();
    counter.click();
    expect(onAccept).toHaveBeenCalledWith("offer-1");
    expect(onDecline).toHaveBeenCalledWith("offer-1");
    expect(onCounter).toHaveBeenCalledWith("offer-1");
  });

  it("the author of a PENDING offer sees the muted waiting line and NO actions", () => {
    renderCard({ senderId: VIEWER });
    expect(
      screen.getByText(`Waiting for ${COUNTERPART_NAME}'s response`),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Counter" })).toBeNull();
  });

  it("a PENDING offer on a non-AVAILABLE listing renders NO actions (D-04)", () => {
    renderCard({ listingStatus: "RESERVED" });
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Counter" })).toBeNull();
    // The chip stays — the card degrades to the negotiation-log read.
    expect(screen.getByText("Pending")).toBeTruthy();
  });

  it("a PENDING offer renders NO actions while the strip status is unknown (room detail still loading)", () => {
    renderCard({ listingStatus: null });
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    expect(screen.getByText("Pending")).toBeTruthy();
  });

  it.each(["ACCEPTED", "DECLINED", "COUNTERED", "SUPERSEDED"] as const)(
    "a resolved offer (%s) renders the chip only — no actions, no waiting line",
    (status) => {
      renderCard({ status });
      expect(screen.getByText(OFFER_LABELS[status])).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Counter" })).toBeNull();
      expect(screen.queryByText(/Waiting for/)).toBeNull();
    },
  );

  it("the ACCEPTED chip carries the SOLD-stamp fill on the stamp variant (bg-foreground text-background, never emerald/red)", () => {
    renderCard({ status: "ACCEPTED" });
    const chip = screen.getByText("Accepted");
    expect(chip.className).toContain("rounded-xs"); // the stamp variant
    expect(chip.className).toContain("bg-foreground");
    expect(chip.className).toContain("text-background");
    expect(chip.className).toContain("border-transparent");
    // Never the accent or destructive text treatments.
    expect(chip.className).not.toContain("text-primary");
    expect(chip.className).not.toContain("text-destructive");
  });

  it.each(["DECLINED", "COUNTERED", "SUPERSEDED"] as const)(
    "the %s chip is the muted stamp treatment",
    (status) => {
      renderCard({ status });
      const chip = screen.getByText(OFFER_LABELS[status]);
      expect(chip.className).toContain("rounded-xs");
      expect(chip.className).toContain("border-current");
      expect(chip.className).toContain("text-muted-foreground");
      expect(chip.className).not.toContain("border-border");
    },
  );
});

describe("OfferCard — room-wide pending gate", () => {
  it("while an offer mutation is pending every action disables and the in-flight one shows Loader2 + 'Accepting…'", () => {
    renderCard({
      offerPending: true,
      pendingAction: { offerId: "offer-1", action: "accept" },
    });
    const accept = screen.getByRole("button", {
      name: /Accepting/,
    }) as HTMLButtonElement;
    expect(accept.disabled).toBe(true);
    expect(accept.textContent).toBe("Accepting…");
    expect(accept.querySelector("svg")?.getAttribute("class")).toContain(
      "animate-spin",
    );
    // Every OTHER offer action across the room is disabled too, labels intact.
    expect(
      (screen.getByRole("button", { name: "Decline" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Counter" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("the in-flight decline shows 'Declining…' while the rest stay disabled with their labels", () => {
    renderCard({
      offerPending: true,
      pendingAction: { offerId: "offer-1", action: "decline" },
    });
    const decline = screen.getByRole("button", {
      name: /Declining/,
    }) as HTMLButtonElement;
    expect(decline.disabled).toBe(true);
    expect(decline.textContent).toBe("Declining…");
    expect(
      (screen.getByRole("button", { name: "Accept" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(screen.getByRole("button", { name: "Accept" }).textContent).toBe(
      "Accept",
    );
  });

  it("a pending gate from ANOTHER offer's resolution disables these actions without stealing the busy label", () => {
    renderCard({
      offerPending: true,
      pendingAction: { offerId: "offer-other", action: "accept" },
    });
    expect(
      (screen.getByRole("button", { name: "Accept" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(screen.getByRole("button", { name: "Accept" }).textContent).toBe(
      "Accept",
    );
  });
});

// 20-04 Task 1 (MOTION-05, TDD RED→GREEN): the offer stamp settles EXACTLY
// once on a real status-prop change — one fade-in + one scale-0.98-to-1
// settle at --motion-base, cleared on animationend (event-anchored, no timer
// races). Mounts and same-status refetches/socket invalidations re-render
// identical elements and never animate (swap-silence by construction).
// jsdom fires no animation events, so the animationend-clear case asserts the
// flag-driven class presence on the changed render and drives the clear via
// fireEvent.animationEnd on the Badge. Additive cases; zero existing
// assertions touched.
describe("OfferCard — MOTION-05 stamp settle (20-04)", () => {
  function settleCardElement(status: NonNullable<RenderOptions["status"]>) {
    return (
      <OfferCard
        message={offerMessage({
          senderId: "user-2",
          offer: {
            id: "offer-1",
            roomId: "room-1",
            authorId: "user-2",
            amount: 120000,
            status,
            createdAt: new Date(Date.now() - 60_000).toISOString(),
          },
        })}
        myUserId={VIEWER}
        counterpartName={COUNTERPART_NAME}
        listingStatus="AVAILABLE"
        offerPending={false}
        pendingAction={null}
        onAccept={vi.fn()}
        onDecline={vi.fn()}
        onCounter={vi.fn()}
      />
    );
  }

  // RTL's rerender reconciles FROM THE ROOT, so the rerender element must
  // carry the SAME harness wrap (QueryClientProvider > MemoryRouter) the
  // mount used — an unwrapped element swaps the root type and REMOUNTS the
  // tree, which would re-initialize the chip's settled status and falsely
  // read as silent (the W-probe lesson: remount ≠ rerender).
  function rerenderCard(
    view: ReturnType<typeof renderListings>,
    status: NonNullable<RenderOptions["status"]>,
  ) {
    view.rerender(
      <QueryClientProvider client={view.queryClient}>
        <MemoryRouter initialEntries={["/"]}>
          {settleCardElement(status)}
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it("stays silent on mount — the chip renders no settle classes", () => {
    renderListings(settleCardElement("PENDING"));
    const chip = screen.getByText("Pending");
    for (const token of [
      "animate-in",
      "fade-in",
      "zoom-in-[98]",
      "duration-(--motion-base)",
      "ease-(--ease-standard)",
    ]) {
      expect(chip.className).not.toContain(token);
    }
  });

  it("settles exactly once on a status-prop change — all five settle tokens on the changed render", () => {
    const view = renderListings(settleCardElement("PENDING"));
    // Mount silence first — the flip is keyed on the CHANGE, never the mount.
    expect(screen.getByText("Pending").className).not.toContain("animate-in");
    rerenderCard(view, "ACCEPTED");
    const settled = screen.getByText("Accepted");
    for (const token of [
      "animate-in",
      "fade-in",
      "zoom-in-[98]",
      "duration-(--motion-base)",
      "ease-(--ease-standard)",
    ]) {
      expect(settled.className).toContain(token);
    }
    // The ACCEPTED neutral fill survives the settle composition byte-identically.
    expect(settled.className).toContain("bg-foreground");
    expect(settled.className).toContain("text-background");
    expect(settled.className).toContain("border-transparent");
  });

  it("stays silent when a refetch rerenders an equal status — no settle classes", () => {
    const view = renderListings(settleCardElement("PENDING"));
    // Same-status rerender (a refetch returning an equal status): the element
    // reconciles identically — no class flip, no settle.
    rerenderCard(view, "PENDING");
    const chip = screen.getByText("Pending");
    expect(chip.className).not.toContain("animate-in");
    expect(chip.className).not.toContain("zoom-in-[98]");
    expect(chip.className).not.toContain("fade-in");
  });

  it("clears the settle on animationend — the classes drop after the one-shot completes", () => {
    const view = renderListings(settleCardElement("PENDING"));
    rerenderCard(view, "COUNTERED");
    const settled = screen.getByText("Countered");
    expect(settled.className).toContain("animate-in");
    // jsdom ships no window.AnimationEvent, so React 19's vendor-prefix
    // detection binds onAnimationEnd to webkitAnimationEnd in tests while
    // real browsers bind animationend (production is correct — this is a
    // jsdom-only registration name). Mirror the real event by dispatching
    // the bubbling name React's test-environment listener actually binds
    // (Pitfall-4 discipline: mirror the real event, never a timer).
    fireEvent(settled, new Event("webkitAnimationEnd", { bubbles: true }));
    expect(settled.className).not.toContain("animate-in");
    expect(settled.className).not.toContain("zoom-in-[98]");
  });
});

// Local mirror of the shared labels for assertions (the component itself must
// import them from @lnm/shared — the plan's grep gate proves that).
const OFFER_LABELS: Record<string, string> = {
  PENDING: "Pending",
  ACCEPTED: "Accepted",
  DECLINED: "Declined",
  COUNTERED: "Countered",
  SUPERSEDED: "Superseded",
};

// 20-03 Task 2 (MOTION-04, TDD RED→GREEN): aria-busy mints tree-wide on every
// mutation-firing Button — present while pending, OMITTED (never falsy) at
// rest. The dialog-opener Counter carries NO aria-busy in any state (opening a
// dialog is not in-flight work). Additive cases; zero existing assertions touched.
describe("OfferCard — MOTION-04 aria-busy mint (20-03)", () => {
  it("the Accept button carries aria-busy while accepting and omits it at rest; the Counter opener never carries it", () => {
    renderCard({
      offerPending: true,
      pendingAction: { offerId: "offer-1", action: "accept" },
    });
    const accept = screen.getByRole("button", {
      name: /Accepting/,
    }) as HTMLButtonElement;
    expect(accept.getAttribute("aria-busy")).toBe("true");
    const counter = screen.getByRole("button", {
      name: "Counter",
    }) as HTMLButtonElement;
    expect(counter.hasAttribute("aria-busy")).toBe(false);
    cleanup();
    renderCard({
      offerPending: false,
      pendingAction: null,
    });
    const restingAccept = screen.getByRole("button", {
      name: "Accept",
    }) as HTMLButtonElement;
    expect(restingAccept.hasAttribute("aria-busy")).toBe(false);
  });
});
