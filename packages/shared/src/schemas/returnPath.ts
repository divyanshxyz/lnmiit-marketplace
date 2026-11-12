// The hardened shared return-path validator (16-02 Task 2, D-02): the client's
// lib/returnPath.ts discipline (S9, 05-04) promoted to the shared contract layer
// and hardened for SERVER consumption. A `from` value rides the OAuth state
// cookie and is re-emitted in a server-issued 302 Location — the exact boundary
// the Pitfall 2 bypass targets: the WHATWG URL parser normalizes a backslash to
// a slash for special schemes, so the client-safe "/\evil.com" (starts with "/",
// not "//") becomes "//evil.com" in a Location header — an open redirect. Hence
// the second rule: the character immediately after the leading slash may be
// neither another slash NOR a backslash (double-slash-anchored and
// backslash-anchored forms both fail closed). Control characters (charCode below
// 32, or exactly 127) fail closed too — header/CRLF smuggling and silently
// truncated Location values must not be expressible through a `from`.
//
// Pure util (batchLabel style): no imports, exactly one exported function. The
// `value is string` type-guard signature is kept byte-compatible with the client
// form so Phase 17's client call sites (AUTH-13 consolidation) port unchanged —
// the client file itself stays untouched this phase (A6). The backslash
// regression-suite extension through the OAuth chain is Phase 17 AUTH-13 scope;
// this matrix pins the validator fail-closed BEFORE any 302 exists to exploit
// (T-16-04).
export function isSafeReturnPath(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (!value.startsWith("/")) return false;
  const next = value.charAt(1);
  if (next === "/" || next === "\\") return false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return false;
  }
  return true;
}
