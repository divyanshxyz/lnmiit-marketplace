import { onlineManager } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

// STATES-03 (19-02): the ONE offline truth — `useIsOffline` wraps TanStack
// Query's module-level `onlineManager` with React's useSyncExternalStore, so
// the OfflineBanner (19-02) and every stale-data label (19-03) consume the
// SAME subscription (the 19-CONTEXT "Offline truth" one-source rule). The
// manager is the source precisely because v5 dropped the browser's own
// onLine flag (it reports false negatives in Chromium) and ships no
// keep-alive probing of any kind: the manager starts online:true and updates
// ONLY from window online/offline events — the same signal
// refetchOnReconnect keys on, so reconnect auto-refetch comes free from the
// query package and no custom reconnect wiring exists. The one-line boot
// seed in main.tsx (landing with the banner wiring) is the tree's single
// permitted navigator online sample — it closes the reload-while-offline gap
// (a page loaded offline would otherwise show nothing until the next
// online/offline transition); no component ever reads the browser flag.
//
// Contract: returns TRUE while the manager is offline, false while online.
// The third useSyncExternalStore argument is getServerSnapshot — it returns
// false because the manager starts online:true; this is a CSR app so the
// server snapshot is never read, but the default keeps the hook total
// (SSR-totality; asserted here as the documented contract in prose — the
// runtime pins live in useOffline.test.tsx). Single export per file
// (react-refresh/only-export-components is warn tree-wide, lint runs
// --max-warnings 0).

/** The ONE offline truth for banner + labels. True = manager says offline. */
export function useIsOffline(): boolean {
  return useSyncExternalStore(
    onlineManager.subscribe,
    () => !onlineManager.isOnline(),
    // getServerSnapshot: the manager starts online:true; SSR-safe default
    // (unused in this CSR app but keeps the hook total).
    () => false,
  );
}
