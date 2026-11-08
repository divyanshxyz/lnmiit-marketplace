import { create } from "zustand";

// Theme store (THEME-01, Phase 9 unit 3): the control surface for the shell
// toggle — light / dark / system. The pre-paint inline script in index.html is
// FIRST-PAINT TRUTH: it applies the `dark` class before the module bundle
// runs, and this store's init ADOPTS that class (reads documentElement
// classList, never re-derives from storage — re-deriving would fight the
// script and reintroduce the flash). The store owns everything after boot:
// the persisted preference label, the imperative class flip, the theme-color
// meta sync, and the system-preference listener (attached only while the
// preference is `system`). Init performs NO DOM writes — this module executes
// transitively under every App.test.tsx render in jsdom (matchMedia is absent
// there; every access is guarded).

export type ThemePreference = "light" | "dark" | "system";

const STORAGE_KEY = "theme";

// Fixed literals per theme for the theme-color UA chrome — NEVER interpolated
// from stored values (ASVS V5: the only content ever written to the meta comes
// from these constants). Both constants track the live palette: dark is the
// verified hex of the night-board background oklch(0.162 0.008 60), re-pinned
// at unit 6; light is the warm board grey.
const THEME_COLOR = { light: "#f2f0ec", dark: "#100d0a" } as const;

// Whitelist read (Pitfall 4): only the exact literals "light" / "dark" are
// honored — garbage, tampered, or absent values degrade to "system", so no
// stored string can ever reach classList or any other DOM surface.
function storedPreference(): ThemePreference {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    if (v === "light" || v === "dark") return v;
  } catch {
    // storage unavailable (private mode, quota, jsdom edge) — session-only
    // degradation: follow the system preference, persist nothing.
  }
  return "system";
}

// jsdom 30.x has NO matchMedia (probe-verified, even with pretendToBeVisual)
// — guard at every touch point, never assume. Production browsers always
// provide it.
function prefersDark(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

// Create-or-update the UA-chrome meta from the fixed THEME_COLOR constants.
function syncThemeColorMeta(dark: boolean): void {
  const content = dark ? THEME_COLOR.dark : THEME_COLOR.light;
  let meta = document.head.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]',
  );
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.appendChild(meta);
  }
  meta.content = content;
}

// The imperative flip: one-frame transition kill (the base-layer
// `html.theme-switching` rule zeroes token-driven transitions tree-wide),
// the literal class toggle (the ONLY class code ever writes besides the
// fixed `theme-switching` guard), meta sync, then two animation frames
// guarantee one painted frame with the guard before releasing it.
function applyClass(dark: boolean): void {
  const root = document.documentElement;
  root.classList.add("theme-switching");
  root.classList.toggle("dark", dark);
  syncThemeColorMeta(dark);
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      root.classList.remove("theme-switching");
    });
  });
}

// Module-scoped listener handle (socket.ts singleton discipline): attach
// while preference is `system`, detach + null otherwise — a StrictMode
// double-mount or repeated setPreference can never stack listeners.
let media: MediaQueryList | null = null;

function onSystemChange(): void {
  // WR-01: the OS flip must move the STORE too, not just the DOM — the shell
  // toggle's icon, aria-label, and next-click computation all derive
  // reactively from `resolved`, so a DOM-only re-skin left the toggle
  // announcing the wrong action and burning its first click. The state write
  // stays atomic with the class flip in this one handler (the theme-switching
  // guard convention rides applyClass); safe at call time — listeners only
  // exist after module init completes, so the useTheme reference is never
  // ahead of initialization (no TDZ).
  const dark = prefersDark();
  applyClass(dark);
  useTheme.setState({ resolved: dark ? "dark" : "light" });
}

function syncMediaListener(p: ThemePreference): void {
  if (typeof window.matchMedia !== "function") return;
  if (p === "system" && !media) {
    media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", onSystemChange);
  } else if (p !== "system" && media) {
    media.removeEventListener("change", onSystemChange);
    media = null;
  }
}

interface ThemeState {
  preference: ThemePreference;
  /** Drives the toggle icon + aria-label reactively — no effects needed. */
  resolved: "light" | "dark";
  setPreference: (p: ThemePreference) => void;
}

export const useTheme = create<ThemeState>()((set) => ({
  // Init: adopt the class the pre-paint script applied (first-paint truth);
  // the localStorage read recovers the preference LABEL only. No DOM writes.
  preference: storedPreference(),
  resolved: document.documentElement.classList.contains("dark")
    ? "dark"
    : "light",
  setPreference: (p) => {
    set({ preference: p });
    try {
      window.localStorage.setItem(STORAGE_KEY, p);
    } catch {
      // session-only degradation — the class still flips below
    }
    const dark = p === "dark" || (p === "system" && prefersDark());
    applyClass(dark);
    set({ resolved: dark ? "dark" : "light" });
    syncMediaListener(p);
  },
}));

// One-shot boot adoption (WR-02): the pre-paint script owns first paint and
// never manages the theme-color meta, so a light boot (stored light or
// system-light) would keep the static dark `#100d0a` from index.html all
// session. Module init above must stay DOM-write-free (this module executes
// transitively under every App.test render), so the catch-up is an explicit
// adoption call instead: App invokes this ONCE on mount (the initSocketBridge
// mount-once idiom), syncing the meta from the adopted `resolved` state.
// Fixed THEME_COLOR literals only — no stored value ever reaches the meta
// (T-09-02/03 hold).
export function initThemeColorMeta(): void {
  syncThemeColorMeta(useTheme.getState().resolved === "dark");
}

// Module-level one-time: attach the system listener if booting as system
// (the class itself was already applied by the script — do NOT re-apply).
syncMediaListener(storedPreference());
