import { describe, expect, it } from "vitest";
import { isSafeReturnPath } from "./returnPath";

// The hardened shared return-path validator (16-02 Task 2, D-02): a `from` value
// is honored ONLY when it is a string starting with exactly one slash whose next
// character is neither another slash nor a backslash, carrying no control
// characters. This is the client's lib/returnPath.ts discipline (S9, 05-04)
// hardened for SERVER consumption: a 302 Location header runs through the WHATWG
// URL parser, which normalizes a backslash to a slash for special schemes — so
// "/\evil.com" (harmless in client pushState) becomes "//evil.com" and an open
// redirect (Pitfall 2). Everything non-conforming fails closed: absolute URLs,
// protocol-relative forms, whitespace prefixes, control characters, and
// non-strings. Pure util — the matrix pins the discipline at its one shared home
// for the 16-03 callback (embed AND consume) and the Phase 17 consolidation.

// The accept/reject matrix (D-02, house describe.each idiom): the accept arm is
// the real-path surface the callback serves; the reject arm closes every
// known bypass vector fail-closed.
describe.each([
  ["/", true],
  ["/chats/room123", true],
  ["/browse?x=1", true],
  ["/listings/abc#section", true],
  ["//evil.com", false],
  ["/\\evil.com", false],
  ["https://evil.com", false],
  ["http://evil.com", false],
  ["javascript:alert(1)", false],
  ["evil.com", false],
  ["", false],
  ["  /path", false],
])("isSafeReturnPath(%s)", (value, expected) => {
  it(`returns ${expected}`, () => {
    expect(isSafeReturnPath(value)).toBe(expected);
  });
});

describe("isSafeReturnPath — the Pitfall 2 server-302 bypass vector (T-16-04)", () => {
  it("rejects the backslash-anchored evil path (WHATWG normalizes the backslash to a slash for special schemes)", () => {
    expect(isSafeReturnPath("/\\evil.com")).toBe(false);
  });
});

describe("isSafeReturnPath — control characters fail closed (D-02)", () => {
  it("rejects a trailing newline", () => {
    expect(isSafeReturnPath("/path\n")).toBe(false);
  });

  it("rejects an embedded NUL", () => {
    expect(isSafeReturnPath("/path\x00")).toBe(false);
  });

  it("rejects a tab-carrying path", () => {
    expect(isSafeReturnPath("/path\ttab")).toBe(false);
  });
});

describe("isSafeReturnPath — non-strings fail closed (D-02)", () => {
  it("rejects null", () => {
    expect(isSafeReturnPath(null)).toBe(false);
  });

  it("rejects undefined", () => {
    expect(isSafeReturnPath(undefined)).toBe(false);
  });

  it("rejects a number", () => {
    expect(isSafeReturnPath(123)).toBe(false);
  });

  it("rejects an empty object", () => {
    expect(isSafeReturnPath({})).toBe(false);
  });

  it("rejects an array", () => {
    expect(isSafeReturnPath([])).toBe(false);
  });

  it("rejects a boolean", () => {
    expect(isSafeReturnPath(true)).toBe(false);
  });
});
