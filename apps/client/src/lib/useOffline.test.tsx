import { onlineManager } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

// STATES-03 (19-02): the ONE offline truth — `useIsOffline` over TanStack
// Query's module-level `onlineManager`, wrapped with React's
// useSyncExternalStore. v5's manager starts online:true and updates ONLY from
// window online/offline events (navigator.onLine was dropped for Chromium
// false negatives; there is no heartbeat) — so components never read
// navigator.onLine and never poll: they subscribe. Contract pins: false at
// manager-online start (jsdom boots online), true after setOnline(false)
// (the setOnline seam notifies subscribers synchronously — A4), false again
// after the flip back, and a fresh mount reads the same manager truth — the
// snapshot is the external store's, not component-local state. Test hygiene:
// beforeEach/afterEach reset with onlineManager.setOnline(true) so offline
// state never leaks across files (jsdom's navigator.onLine is true by
// default — A6). The hook's getServerSnapshot (returns false) is asserted as
// the module's documented contract in useOffline.ts's comment header — CSR
// app, never runtime-tested here.
//
// 16-02 TDD-RED seam: the hook module does not exist at RED, so the suite
// imports it through a CAUGHT dynamic import whose specifier is a
// string-annotated variable (HOOK_MODULE) — a static import would be an
// INVALID_RED load failure and a literal specifier would trip tsc's TS2307 at
// the RED commit's typecheck gate. A failed import is caught and the binding
// falls back to a throwing stub, so every target test fails on its own body
// (bare, TAP-parseable) instead of crashing the file at load. GREEN re-pins
// this to the plain static import.

const HOOK_MODULE: string = "./useOffline";
let useIsOffline: () => boolean;

beforeAll(async () => {
  try {
    const mod = await import(HOOK_MODULE);
    useIsOffline = mod.useIsOffline;
  } catch {
    useIsOffline = () => {
      throw new Error("useOffline.ts is not minted yet (RED)");
    };
  }
});

beforeEach(() => {
  onlineManager.setOnline(true);
});

afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
});

describe("useIsOffline (the ONE offline source)", () => {
  it("returns false when the manager is online (initial jsdom state)", () => {
    const { result } = renderHook(() => useIsOffline());
    expect(result.current).toBe(false);
  });

  it("re-renders to true after onlineManager.setOnline(false)", () => {
    const { result } = renderHook(() => useIsOffline());
    act(() => {
      onlineManager.setOnline(false);
    });
    expect(result.current).toBe(true);
  });

  it("returns false again after onlineManager.setOnline(true) — the flip back", () => {
    const { result } = renderHook(() => useIsOffline());
    act(() => {
      onlineManager.setOnline(false);
    });
    expect(result.current).toBe(true);
    act(() => {
      onlineManager.setOnline(true);
    });
    expect(result.current).toBe(false);
  });

  it("a fresh mount reads the same manager truth (the external store, not local state)", () => {
    const first = renderHook(() => useIsOffline());
    act(() => {
      onlineManager.setOnline(false);
    });
    expect(first.result.current).toBe(true);
    first.unmount();
    const second = renderHook(() => useIsOffline());
    expect(second.result.current).toBe(true);
    act(() => {
      onlineManager.setOnline(true);
    });
    expect(second.result.current).toBe(false);
  });
});
