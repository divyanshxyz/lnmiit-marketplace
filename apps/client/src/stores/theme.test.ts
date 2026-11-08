import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initThemeColorMeta, useTheme } from "./theme";

// THEME-01 store unit proof (renderer-free — assertions ride getState() +
// direct DOM/localStorage reads, never render(); recentlyViewed.test.ts
// discipline extended for the two extra environment surfaces this store
// touches: documentElement classList and the matchMedia stub seam). jsdom
// facts (09-PATTERNS SP-3, probe-verified 2026-11-08): matchMedia is
// UNDEFINED here — stub via vi.stubGlobal only where a test needs it —
// while requestAnimationFrame IS available (pretendToBeVisual default), so
// the store's rAF x2 guard removal works unstubbed.

function storedThemeLabel(): string | null {
  return localStorage.getItem("theme");
}

describe("theme store (THEME-01)", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.className = "";
    // Head fixture reset: prior tests' theme-color meta writes must not leak
    // into the init-adoption assertions (they pin exact content against a
    // simulated static markup).
    document.head.querySelector('meta[name="theme-color"]')?.remove();
    useTheme.setState({ preference: "system", resolved: "light" });
  });

  afterEach(() => {
    // Force-detach any attached system listener BEFORE the matchMedia stub
    // goes away — the module-level `media` handle survives across tests, and
    // the store's own guard would return early on an unstubbed environment,
    // leaking the listener into the next test.
    useTheme.getState().setPreference("light");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("setPreference('dark') round-trips: class applied, persisted, resolved + meta synced", () => {
    useTheme.getState().setPreference("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(storedThemeLabel()).toBe("dark");
    expect(useTheme.getState().resolved).toBe("dark");
    expect(useTheme.getState().preference).toBe("dark");
    const meta = document.head.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    // Re-pinned at unit 6: the night-board background's verified hex.
    expect(meta?.content).toBe("#100d0a");
  });

  it("setPreference('light') round-trips: class removed, persisted, meta synced to light", () => {
    useTheme.getState().setPreference("dark");
    useTheme.getState().setPreference("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(storedThemeLabel()).toBe("light");
    expect(useTheme.getState().resolved).toBe("light");
    const meta = document.head.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    expect(meta?.content).toBe("#f2f0ec");
  });

  it("setPreference('system') adopts the stubbed matchMedia result", () => {
    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: true,
        addEventListener,
        removeEventListener,
      })),
    );
    useTheme.getState().setPreference("system");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(useTheme.getState().resolved).toBe("dark");
    expect(useTheme.getState().preference).toBe("system");
    // system never persists a label — the OS preference is re-read each boot
    expect(storedThemeLabel()).toBe("system");
  });

  it("storage-unavailable degradation: the class still flips, nothing throws", () => {
    const throwingStorage = {
      getItem: vi.fn(() => {
        throw new Error("denied");
      }),
      setItem: vi.fn(() => {
        throw new Error("denied");
      }),
      removeItem: vi.fn(),
      clear: vi.fn(),
    };
    vi.stubGlobal("localStorage", throwingStorage);
    expect(() => useTheme.getState().setPreference("dark")).not.toThrow();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(useTheme.getState().resolved).toBe("dark");
  });

  it("listener lifecycle: attaches on system, detaches on an explicit preference, never stacks", () => {
    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: false,
        addEventListener,
        removeEventListener,
      })),
    );
    useTheme.getState().setPreference("system");
    expect(addEventListener).toHaveBeenCalledTimes(1);
    // Repeating the same system call must NOT stack a second listener
    // (idempotency edge: attach-only-while-absent symmetry).
    useTheme.getState().setPreference("system");
    expect(addEventListener).toHaveBeenCalledTimes(1);
    useTheme.getState().setPreference("dark");
    expect(removeEventListener).toHaveBeenCalledTimes(1);
    // Back to system: a fresh attach on the (stubbed) media query.
    useTheme.getState().setPreference("system");
    expect(addEventListener).toHaveBeenCalledTimes(2);
  });

  it("OS preference change while preference is system: resolved follows the class flip (WR-01)", () => {
    // Controllable OS preference: the stub reads `matches` live, so flipping
    // the variable simulates the OS changing light<->dark under a live
    // listener (scheduled night-shift / docked-in-a-dark-room path).
    let matches = true;
    const handlers: Array<() => void> = [];
    vi.stubGlobal(
      "matchMedia",
      vi.fn((_query: string) => ({
        matches,
        addEventListener: vi.fn((_type: string, handler: () => void) => {
          handlers.push(handler);
        }),
        removeEventListener: vi.fn(),
      })),
    );
    useTheme.getState().setPreference("system");
    // dark system boot adopted via the stub
    expect(useTheme.getState().resolved).toBe("dark");
    // The OS flips to light: the registered matchMedia handler fires…
    matches = false;
    handlers[0]?.();
    // …and BOTH surfaces move — the DOM re-skins (applyClass) AND the
    // store's `resolved` follows, so the toggle icon/aria-label re-derive
    // correctly and the first click applies the intended theme.
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(useTheme.getState().resolved).toBe("light");
    // OS flips must not touch the persisted preference label
    expect(useTheme.getState().preference).toBe("system");
    const meta = document.head.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    // the meta rides the same flip path (applyClass's fixed-literal sync)
    expect(meta?.content).toBe("#f2f0ec");
    // And back: the same listener stays attached and drives both directions.
    matches = true;
    handlers[0]?.();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(useTheme.getState().resolved).toBe("dark");
  });

  it("whitelist: a bogus stored value degrades to system at boot, never a class", async () => {
    localStorage.setItem("theme", "bogus");
    vi.resetModules();
    const { useTheme: fresh } = await import("./theme");
    // The whitelist read resolved "system" from the garbage value…
    expect(fresh.getState().preference).toBe("system");
    // …and init performed NO DOM writes: classList untouched (the pre-paint
    // script is first-paint truth — the store never re-derives or re-applies).
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(fresh.getState().resolved).toBe("light");
  });

  it("init adopts the applied class and recovers only the preference label", async () => {
    // Simulate the pre-paint script's outcome: class applied, stored label dark.
    document.documentElement.classList.add("dark");
    localStorage.setItem("theme", "dark");
    vi.resetModules();
    const { useTheme: fresh } = await import("./theme");
    expect(fresh.getState().resolved).toBe("dark");
    expect(fresh.getState().preference).toBe("dark");
    // System-preferring user (no stored key) with the class applied by the
    // script: resolved adopts the class, preference stays system.
    localStorage.clear();
    vi.resetModules();
    const { useTheme: freshSystem } = await import("./theme");
    expect(freshSystem.getState().resolved).toBe("dark");
    expect(freshSystem.getState().preference).toBe("system");
  });

  it("init-adoption (WR-02): a light boot corrects the static dark theme-color meta", () => {
    // Simulate the shipped index.html: the static meta carries the dark
    // literal and the pre-paint script's light path returns before ever
    // touching it. Both light-boot flavors (stored light, system-light)
    // resolve "light" at init — the beforeEach reset provides that state.
    const staticMeta = document.createElement("meta");
    staticMeta.name = "theme-color";
    staticMeta.content = "#100d0a";
    document.head.appendChild(staticMeta);
    initThemeColorMeta();
    const meta = document.head.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    expect(meta?.content).toBe("#f2f0ec");
    // Meta-only adoption: the class stays the script's business (no writes).
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("init-adoption (WR-02): a dark boot creates the meta from the fixed dark literal", () => {
    // No meta in head (beforeEach cleared it); resolved set to dark for the
    // dark-boot simulation (the script applied the class, init adopted it).
    useTheme.setState({ resolved: "dark" });
    initThemeColorMeta();
    const meta = document.head.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    expect(meta).not.toBeNull();
    expect(meta?.content).toBe("#100d0a");
    // Meta-only adoption here too — no class writes on the init path.
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });
});
