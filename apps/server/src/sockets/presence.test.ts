import { beforeEach, describe, expect, it } from "vitest";
import { addSocket, online, removeSocket, resetForTests } from "./presence";

// The presence Map's unit contract (CHAT-04/D-14, 05-03; RESEARCH Pattern 5 + Pitfall
// 9): pure unit — no DB, no sockets, no other service. The transition booleans pinned
// here are the CONTRACT two consumers build on: handlers.ts emits presence:update only
// when addSocket/removeSocket report 0→1 / 1→0, and 05-05's offline check reads
// online() as the D-14 "offline = no live socket" lookup (zero Redis). The Set
// semantics are the multi-tab fix: a single-value Map would flip the dot off when the
// FIRST tab closes while a second is still open (Pitfall 9's exact lie).

beforeEach(() => {
  resetForTests();
});

describe("addSocket — the 0→1 transition", () => {
  it("returns true on the FIRST socket only; a second tab joins the Set silently (multi-tab counts once)", () => {
    expect(addSocket("u1", "s1")).toBe(true); // 0→1 — the dot flips on
    expect(addSocket("u1", "s2")).toBe(false); // second tab — NO second broadcast
    expect(addSocket("u1", "s3")).toBe(false);
  });

  it("separate users each get their own 0→1", () => {
    expect(addSocket("u1", "s1")).toBe(true);
    expect(addSocket("u2", "s1")).toBe(true); // same socketId space is irrelevant — keyed by user
  });
});

describe("online — the D-14 lookup", () => {
  it("is true while ANY socket remains and false once the last one leaves", () => {
    expect(online("u1")).toBe(false);
    addSocket("u1", "s1");
    addSocket("u1", "s2");
    expect(online("u1")).toBe(true);
    removeSocket("u1", "s1");
    expect(online("u1")).toBe(true); // the second tab keeps the user online
    removeSocket("u1", "s2");
    expect(online("u1")).toBe(false);
  });

  it("answers false for a userId never seen — the offline miss CHAT-05's notify path makes", () => {
    expect(online("nobody")).toBe(false);
  });
});

describe("removeSocket — the 1→0 transition", () => {
  it("returns false while a second tab persists and true ONLY on the last removal (1→0 exactly once)", () => {
    addSocket("u1", "s1");
    addSocket("u1", "s2");
    expect(removeSocket("u1", "s1")).toBe(false); // one tab still open — stay online
    expect(online("u1")).toBe(true);
    expect(removeSocket("u1", "s2")).toBe(true); // the LAST tab — exactly one 1→0
    expect(online("u1")).toBe(false);
    expect(removeSocket("u1", "s2")).toBe(false); // no second 1→0 on a repeat remove
  });

  it("is a safe no-op (false) for an unknown socketId or unknown user — never a phantom offline", () => {
    expect(removeSocket("u1", "ghost")).toBe(false);
    addSocket("u1", "s1");
    expect(removeSocket("u1", "ghost")).toBe(false);
    expect(online("u1")).toBe(true); // the real socket survives the ghost remove
    expect(removeSocket("ghost-user", "ghost")).toBe(false);
  });
});

describe("resetForTests", () => {
  it("clears all state between tests", () => {
    addSocket("u1", "s1");
    expect(online("u1")).toBe(true);
    resetForTests();
    expect(online("u1")).toBe(false);
    // And the next lifecycle starts from a clean 0→1.
    expect(addSocket("u1", "s1")).toBe(true);
  });
});
