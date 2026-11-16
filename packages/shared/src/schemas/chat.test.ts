import { describe, expect, it } from "vitest";
import {
  OFFER_STATE_LABELS,
  SYSTEM_NOTE_RESERVED,
  chatCursorSchema,
  chatRoomSummarySchema,
  messageBodySchema,
  messageSchema,
  offerAmountSchema,
  offerStatusEnum,
} from "./chat";

// The shared chat contract suite (CHAT-01/02, 05-01): the amount edge-probe boundary
// rows (CHAT-03, resolved explicit), the message union's illegal-combination guards,
// the composer cap, and the cursor idiom. Copying listing.test.ts's shape.

describe("offerAmountSchema — integer paise bounds (edge probe CHAT-03)", () => {
  it("rejects 99 paise and accepts 100 (₹1 minimum per UI-SPEC)", () => {
    expect(offerAmountSchema.safeParse(99).success).toBe(false);
    expect(offerAmountSchema.safeParse(100).success).toBe(true);
  });

  it("accepts the int4 paise ceiling 2147483600 and rejects 2147483601 (WR-02 overflow guard shape)", () => {
    expect(offerAmountSchema.safeParse(2_147_483_600).success).toBe(true);
    expect(offerAmountSchema.safeParse(2_147_483_601).success).toBe(false);
  });

  it("rejects non-integer amounts — integer paise, never float", () => {
    expect(offerAmountSchema.safeParse(100.5).success).toBe(false);
    expect(offerAmountSchema.safeParse(1500.25).success).toBe(false);
  });
});

describe("messageSchema — the kind-discriminated union", () => {
  const base = {
    id: "m1",
    roomId: "r1",
    createdAt: "2026-11-02T00:00:00.000Z",
  };
  const offer = {
    id: "o1",
    roomId: "r1",
    authorId: "u1",
    amount: 150_000,
    status: "PENDING",
    createdAt: "2026-11-02T00:00:00.000Z",
  } as const;

  it("parses a TEXT message and rejects one carrying a non-null offer", () => {
    expect(
      messageSchema.safeParse({
        ...base,
        kind: "TEXT",
        senderId: "u1",
        body: "hi, is this available?",
        offer: null,
      }).success,
    ).toBe(true);
    expect(
      messageSchema.safeParse({
        ...base,
        kind: "TEXT",
        senderId: "u1",
        body: "hi",
        offer,
      }).success,
    ).toBe(false);
  });

  it("parses an OFFER message and rejects one without the offer payload", () => {
    expect(
      messageSchema.safeParse({
        ...base,
        kind: "OFFER",
        senderId: "u1",
        body: null,
        offer,
      }).success,
    ).toBe(true);
    expect(
      messageSchema.safeParse({
        ...base,
        kind: "OFFER",
        senderId: "u1",
        body: null,
        offer: null,
      }).success,
    ).toBe(false);
  });

  it("parses a SYSTEM note and rejects one with a non-null senderId (D-03 sender-less)", () => {
    expect(
      messageSchema.safeParse({
        ...base,
        kind: "SYSTEM",
        senderId: null,
        body: SYSTEM_NOTE_RESERVED,
        offer: null,
      }).success,
    ).toBe(true);
    expect(
      messageSchema.safeParse({
        ...base,
        kind: "SYSTEM",
        senderId: "u1",
        body: SYSTEM_NOTE_RESERVED,
        offer: null,
      }).success,
    ).toBe(false);
  });

  it("rejects an unknown kind and a TEXT message with an out-of-range body", () => {
    expect(
      messageSchema.safeParse({ ...base, kind: "REACTION", senderId: "u1" })
        .success,
    ).toBe(false);
    expect(
      messageSchema.safeParse({
        ...base,
        kind: "TEXT",
        senderId: "u1",
        body: "",
        offer: null,
      }).success,
    ).toBe(false);
  });
});

describe("messageBodySchema — the UI-SPEC composer cap", () => {
  it("accepts exactly 2000 chars and rejects 2001", () => {
    expect(messageBodySchema.safeParse("a".repeat(2000)).success).toBe(true);
    expect(messageBodySchema.safeParse("a".repeat(2001)).success).toBe(false);
  });

  it("rejects the empty body (min 1)", () => {
    expect(messageBodySchema.safeParse("").success).toBe(false);
  });
});

describe("chatCursorSchema — the history keyset token", () => {
  it("round-trips a { c, id } payload through base64url", () => {
    const payload = {
      c: "2026-11-02T00:00:00.000Z",
      id: "msg_abc123",
    };
    const token = Buffer.from(JSON.stringify(payload)).toString("base64url");
    expect(chatCursorSchema.parse(token)).toEqual(payload);
  });

  it("rejects garbage tokens — never silently page 1", () => {
    expect(() => chatCursorSchema.parse("garbage")).toThrow();
    expect(() =>
      chatCursorSchema.parse(
        Buffer.from(JSON.stringify({ nope: 1 })).toString("base64url"),
      ),
    ).toThrow();
    // A shape-valid token with a non-timestamp boundary fails at the contract (WR-02 idiom).
    expect(() =>
      chatCursorSchema.parse(
        Buffer.from(JSON.stringify({ c: "not-a-date", id: "x" })).toString(
          "base64url",
        ),
      ),
    ).toThrow();
  });
});

describe("shared value-set ownership", () => {
  it("OFFER_STATE_LABELS covers all five offer states with their display labels", () => {
    const states = offerStatusEnum.options;
    expect(states).toEqual([
      "PENDING",
      "ACCEPTED",
      "DECLINED",
      "COUNTERED",
      "SUPERSEDED",
    ]);
    for (const state of states) {
      expect(typeof OFFER_STATE_LABELS[state]).toBe("string");
      expect(OFFER_STATE_LABELS[state].length).toBeGreaterThan(0);
    }
  });

  it("SYSTEM_NOTE_RESERVED is the exact D-03 literal", () => {
    expect(SYSTEM_NOTE_RESERVED).toBe("This item is now reserved");
  });
});

describe("chatRoomSummarySchema unreadCount (UI-10, 18-01 wire extension)", () => {
  // The same minimal hub-row fixture shape the D-10 contract carries — the
  // stale-payload zero-churn proof rides it (the verbatim P10 imageCount
  // precedent shape from listing.test.ts's imageCount block).
  const summaryFixture = {
    id: "room1",
    listing: {
      slug: "mountain-cycle-abc12345",
      title: "Mountain cycle",
      price: 150_000,
      status: "AVAILABLE",
      coverPublicId: null,
    },
    counterpart: { id: "u2", displayName: "Riya Seller" },
    lastActivityAt: "2026-11-02T00:00:00.000Z",
    lastEvent: { kind: "NONE", body: null, offer: null, createdAt: null },
  };

  it("parses a stale payload with the field absent (additive, zero churn)", () => {
    const room = chatRoomSummarySchema.parse(summaryFixture);
    expect(room.unreadCount).toBeUndefined();
  });

  it("accepts unreadCount 0 and 3 (the server-projected display-only values)", () => {
    expect(
      chatRoomSummarySchema.parse({ ...summaryFixture, unreadCount: 0 })
        .unreadCount,
    ).toBe(0);
    expect(
      chatRoomSummarySchema.parse({ ...summaryFixture, unreadCount: 3 })
        .unreadCount,
    ).toBe(3);
  });

  it("rejects -1 and 2.5 (int + min(0) — a count is never negative or fractional)", () => {
    expect(() =>
      chatRoomSummarySchema.parse({ ...summaryFixture, unreadCount: -1 }),
    ).toThrow();
    expect(() =>
      chatRoomSummarySchema.parse({ ...summaryFixture, unreadCount: 2.5 }),
    ).toThrow();
  });
});
