import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import "./index.css";

// First TanStack Query wiring (Phase 3): server state joins the client. apiFetch
// remains the transport under every queryFn. The provider sits OUTSIDE the router
// so every route shares one client (retry once, then surface the error state;
// 30s staleTime keeps chip/filter toggles from refetching unchanged views).
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 30_000 } },
});

// Reload-while-offline seed (19-02 STATES-03; 19-RESEARCH Open Question 1
// ADOPTED): v5's onlineManager starts online:true and updates ONLY from
// window online/offline events — a page LOADED while already offline would
// otherwise show no banner and no stale labels until the next transition.
// This one module-scope read of the browser's onLine flag seeds the manager
// at boot; it is the tree's ONLY navigator online read (every component
// consumes useIsOffline instead) and introduces no polling and no timers —
// the manager stays event-driven after boot.
if (!navigator.onLine) onlineManager.setOnline(false);

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </QueryClientProvider>,
);
