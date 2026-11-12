import { describe, expect, it } from "vitest";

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

// 16-02 RED-era loader aid (the 16-01 cast precedent): the module does not exist
// yet — the caught dynamic import keeps this file loadable so every row fails on
// its own assertion instead of crashing the suite load. The `: string` annotation
// keeps tsc from statically resolving (and erroring on) the not-yet-existing path.
const returnPathModule: string = "./returnPath";
let isSafeReturnPath: ((value: unknown) => unknown) | undefined;
try {
  isSafeReturnPath = (
    (await import(returnPathModule)) as {
      isSafeReturnPath?: (value: unknown) => unknown;
    }
  ).isSafeReturnPath;
} catch {
  isSafeReturnPath = undefined;
}

const probe = (value: unknown): unknown => isSafeReturnPath?.(value);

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
    expect(probe(value)).toBe(expected);
  });
});

describe("isSafeReturnPath — the Pitfall 2 server-302 bypass vector (T-16-04)", () => {
  it("rejects the backslash-anchored evil path (WHATWG normalizes the backslash to a slash for special schemes)", () => {
    expect(probe("/\\evil.com")).toBe(false);
  });
});

describe("isSafeReturnPath — control characters fail closed (D-02)", () => {
  it("rejects a trailing newline", () => {
    expect(probe("/path\n")).toBe(false);
  });

  it("rejects an embedded NUL", () => {
    expect(probe("/path\x00")).toBe(false);
  });

  it("rejects a tab-carrying path", () => {
    expect(probe("/path\ttab")).toBe(false);
  });
});

describe("isSafeReturnPath — non-strings fail closed (D-02)", () => {
  it("rejects null", () => {
    expect(probe(null)).toBe(false);
  });

  it("rejects undefined", () => {
    expect(probe(undefined)).toBe(false);
  });

  it("rejects a number", () => {
    expect(probe(123)).toBe(false);
  });

  it("rejects an empty object", () => {
    expect(probe({})).toBe(false);
  });

  it("rejects an array", () => {
    expect(probe([])).toBe(false);
  });

  it("rejects a boolean", () => {
    expect(probe(true)).toBe(false);
  });
});
