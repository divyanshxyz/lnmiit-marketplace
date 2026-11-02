// S9 from-carry validation (T-05-10 open-redirect gate, 05-04): a `from`
// router-state value is honored ONLY when it is a same-origin absolute PATH —
// a string starting with "/" that is not protocol-relative ("//host").
// Absolute URLs ("https://evil.com"), protocol-relative forms, and anything
// that is not a string fail closed: the caller keeps today's hardcoded target,
// so no crafted deep link can bounce a sign-in off-origin. Pure util
// (batchLabel style) — shared by RequireAuth's consumers: the auth screens'
// success handlers (VerifyOtpScreen, CompleteProfileScreen). Unit-asserted in
// auth.screens.test.tsx.
export function isSafeReturnPath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//")
  );
}
