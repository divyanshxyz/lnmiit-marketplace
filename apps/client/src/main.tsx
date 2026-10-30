import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </QueryClientProvider>,
);
