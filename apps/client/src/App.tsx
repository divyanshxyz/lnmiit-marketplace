import { healthResponseSchema, type HealthResponse } from "@lnm/shared";
import { useQueryClient } from "@tanstack/react-query";
import {
  BadgeCheck,
  Gavel,
  Heart,
  MessageCircle,
  Moon,
  Plus,
  Sun,
  Tags,
} from "lucide-react";
import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import {
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { AdminQueuePage } from "./admin/AdminQueuePage";
import { CompleteProfileScreen } from "./auth/CompleteProfileScreen";
import { ProfileScreen } from "./auth/ProfileScreen";
import { RequestOtpScreen } from "./auth/RequestOtpScreen";
import { RequireAuth, Splash } from "./auth/RequireAuth";
import { VerifyOtpScreen } from "./auth/VerifyOtpScreen";
import { Badge } from "./badge";
import { Button, buttonVariants } from "./button";
import { ChatRoomPage } from "./chats/ChatRoomPage";
import { ChatsHubPage } from "./chats/ChatsHubPage";
import { ErrorState } from "./components/ErrorState";
import { Logo } from "./components/Logo";
import { NotFoundPage } from "./components/NotFoundPage";
import { OfflineBanner } from "./components/OfflineBanner";
import { apiFetch, SessionEndedError } from "./lib/apiFetch";
import { parseApiError } from "./lib/apiError";
import { initSocketBridge } from "./lib/socket";
import { FavoritesPage } from "./listings/FavoritesPage";
import { FeedPage } from "./listings/FeedPage";
import { ListingDetailPage } from "./listings/ListingDetailPage";
import { ListingFormPage } from "./listings/ListingFormPage";
import { MyListingsPage } from "./listings/MyListingsPage";
import { SafetyPage } from "./safety/SafetyPage";
import { useSession } from "./stores/session";
import { initThemeColorMeta, useTheme } from "./stores/theme";

// The tree's FIRST lazy route (LAND-07, 21-01 — 21-RESEARCH Pattern 2): the
// landing is a standalone public page outside AppShell/RequireAuth, so its
// chunk rides React.lazy + Suspense (RR7 declarative mode has no route-level
// lazy property) with a fallback that renders NOTHING — no skeleton, no
// spinner, no new loading chrome for a static page (UI-SPEC lazy-chunk row).
// The boot splash below owns the loading window, so the landing never
// renders mid-session-resolution.
//
// WR-01 (21-REVIEW): a rejected chunk import is toxic twice over — React.lazy
// caches the rejection on the lazy type (every later render re-throws it, so
// nothing ever retries) and the module-scope prefetch would surface as an
// unhandled promise rejection. The loader below is the retry-capable seam
// both consumers share; the recovery UI is the route-scoped boundary +
// per-attempt lazy in LandingRoute (above App):
// 1. loadLanding memoizes ONE module record — the prefetch and the lazy share
//    the single fetch (no race) — and CLEARS the record on rejection, so any
//    later attempt (the boundary's retry, a navigation back to /) re-issues a
//    fresh import instead of replaying the cached rejection.
// 2. makeLandingLazy mints a FRESH lazy per attempt: a rejected lazy is
//    unrecoverable in place (its cached payload re-throws forever), so the
//    boundary's retry remounts a new lazy whose loader re-invokes loadLanding.
// 3. The prefetch line stays warm-up-only: its failure is non-actionable (the
//    route-level attempt owns user-visible recovery), so the rejection is
//    silenced instead of surfacing unhandled.
let landingChunk: Promise<typeof import("./landing/LandingPage")> | null = null;
function loadLanding() {
  landingChunk ??= import("./landing/LandingPage").catch((err: unknown) => {
    landingChunk = null; // a rejection must never poison the next attempt
    throw err;
  });
  return landingChunk;
}
const makeLandingLazy = () => lazy(() => loadLanding());
// Prefetch (research Pattern 2 step 4, its own documented line): warms the
// landing chunk during the splash window — module scope, no state — so the
// first root-path visit never shows even the blank suspense window.
void loadLanding().catch(() => {});

// Boot (AUTH-02): one GET /api/auth/me while the splash is up. A 401 here rides the
// wrapper's silent refresh + one replay (the /me path is NOT excluded); only a
// second 401 means there is genuinely no session -> anonymous. SessionEndedError is
// already backed by the wrapper's setAnonymous.
function useSessionBootstrap() {
  useEffect(() => {
    let cancelled = false;
    apiFetch("/api/auth/me")
      .then(async (res) => {
        if (!res.ok) {
          if (!cancelled) useSession.getState().setAnonymous();
          return;
        }
        const payload = await res.json();
        if (!cancelled) useSession.getState().setSession(payload);
      })
      .catch(() => {
        // SessionEndedError (refresh failed twice): the wrapper already flipped the
        // store to anonymous; anything else is a network failure — anonymous is the
        // safe landing because the splash must never hang forever.
        if (!cancelled) useSession.getState().setAnonymous();
      });
    return () => {
      cancelled = true;
    };
  }, []);
}

// UX-only role gate for /admin (D-02, 06-05): a session whose role is not
// ADMIN is redirected to the member feed at /browse (21-01 LAND-07
// re-target — resolved Open Question 1: "home = feed" semantics survive the
// route swap) — no dashboard shell, no 403 flash. The server's
// router-level requireAuth()+requireAdmin stays authoritative for every
// /api/admin call (a stale/lying client gate can only ever hit the queue's
// own 403 alert slot). A missing/absent role degrades to STUDENT (the 06-03
// session-widening default) — old cached sessions never see admin chrome.
function AdminRoleGate({ children }: { children: ReactNode }) {
  const user = useSession((s) => s.user);
  if (user?.role !== "ADMIN") return <Navigate to="/browse" replace />;
  return <>{children}</>;
}

// App chrome (10-UI-SPEC §Surface Contracts §1 "Shell (AppShell in App.tsx)",
// UI-04 — the Phase 10 restyle of the UI-SPEC S1, D-03 shell swap): the h-14
// top bar (bg-card, border-b border-border) is now the scroll-anchored app
// bar — sticky top-0 z-40 — app name left; the right cluster swaps by session
// status: anonymous renders a ghost "Sign in" -> /auth where the member cluster
// sits (no Sell CTA — visitors get no dead auth-wall click); authenticated
// leads with the accent-filled "Sell an item" CTA (Plus icon -> /listings/new,
// 03-08; label re-pinned from "Sell" per 10-UI-SPEC §Copywriting Contract)
// before the Phase 2 cluster (display name truncated max-w-40 with full value
// in title, the Verified badge as the ink-stamp signature, ghost "Log out").
// Sell/Sign in always visible; targets stay >= 32px.
// S1 collapse rules (04-06 G-04-2, §S1 line 99; extended 05-04 D-11): the
// display-name button hides below sm (its span is the sole content) and the
// Verified badge below md; the sub-sm width budget (cluster gap-2, max-sm:px-2
// on the member buttons, brand min-w-0 truncate) absorbed the four-button
// cluster at 353.3px <= 360px — the fifth button (Chats) rides the same
// squeeze with the brand truncate as the designated absorber (re-proven by
// App.test.tsx's collapse-contract test). Phase 9 unit 3 (THEME-01) appends
// the icon-only theme toggle far right as the cluster's last member in BOTH
// branches; the max-sm:px-2 squeeze list is unchanged and the brand truncate
// absorber covers six buttons. Phase 10 (10-UI-SPEC §1, UI-04) restyles the
// geometry: the member nav rows ride the 09 spec's sanctioned h-9 36px lever
// raise (member ghost buttons, the identity button, Log out, and the Sell CTA
// at size="lg"; the toggle at size="icon-lg" = size-9) — heights only, widths
// unchanged — and the Sell label joins the icon-only-below-sm pattern (its
// span hides below sm, the aria-label carries the name per WCAG 2.5.3), so
// the sub-sm cluster SHRINKS versus "Sell"-as-text: the width budget improves
// under the same absorber.
function AppShell({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const status = useSession((s) => s.status);
  const user = useSession((s) => s.user);
  const resolved = useTheme((s) => s.resolved);
  const setPreference = useTheme((s) => s.setPreference);

  // Order-safe document titles (LAND-07, 21-01 — 21-RESEARCH Pattern 3): the
  // neutral default resets PRE-PAINT (useLayoutEffect fires before the
  // browser repaints, hence before every passive effect) keyed on the
  // pathname. On cold boot at a titled page the reset has already run by the
  // time the page's passive title effect (lib/useDocumentTitle) assigns its
  // title, so the default can never clobber it; navigating to any title-less
  // shell page re-resets here, killing the stale-title class tree-wide. The
  // landing sits OUTSIDE the shell — no reset competes with it.
  useLayoutEffect(() => {
    document.title = "LNMIIT Marketplace";
  }, [location.pathname]);

  async function logout() {
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
      useSession.getState().setAnonymous();
      navigate("/auth", { replace: true });
    } catch (err) {
      // SessionEndedError: the wrapper already set anonymous — land on the
      // request screen with the session-ended Alert (auth-error-recovery row).
      navigate("/auth", {
        state: { sessionEnded: err instanceof SessionEndedError },
        replace: true,
      });
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground has-[[data-slot=chat-room]]:h-dvh has-[[data-slot=chat-room]]:overflow-hidden">
      <header className="sticky top-0 z-40 flex h-14 shrink-0 items-center justify-between border-b border-border bg-card px-4">
        <Logo />
        <div className="flex items-center gap-2 sm:gap-3">
          {status === "authenticated" ? (
            <>
              {/* S1 member nav group (05-04, D-11): Chats leads the group —
                  /chats is the phase's most time-critical surface (offer-received
                  emails deep-link here), and the locked 04-05 invariants hold:
                  Saved -> My listings follow, both BEFORE the Sell CTA. The
                  Chats button copies the Saved/My-listings ghost pattern
                  verbatim (max-sm:px-2 squeeze, hidden-below-sm label span,
                  aria-label carrying the visible label per WCAG 2.5.3, >= 32px
                  target); the fifth button's ~40px sub-sm cost is absorbed by
                  the brand's min-w-0 truncate (the D-11 width-budget lever),
                  re-proven by the extended collapse-contract test in
                  App.test.tsx. Member-only — anonymous sessions render none of
                  these links (all three hubs are auth-gated — no dead click). */}
              <Button
                variant="ghost"
                type="button"
                size="lg"
                className="max-sm:px-2"
                aria-label="Chats"
                onClick={() => navigate("/chats")}
              >
                <MessageCircle aria-hidden="true" />
                <span className="hidden sm:inline">Chats</span>
              </Button>
              {/* S1 nav pair (04-05): Saved -> /favorites, My listings ->
                  /my-listings — ordered before the Sell CTA. Ghost Buttons
                  navigating client-side; below sm the labels collapse to
                  icon-only with the aria-label carrying the visible label
                  (WCAG 2.5.3) and the h-9 size="lg" lever keeping the >= 32px
                  target (10-UI-SPEC §1 nav-row geometry). */}
              <Button
                variant="ghost"
                type="button"
                size="lg"
                className="max-sm:px-2"
                aria-label="Saved items"
                onClick={() => navigate("/favorites")}
              >
                <Heart aria-hidden="true" />
                <span className="hidden sm:inline">Saved</span>
              </Button>
              <Button
                variant="ghost"
                type="button"
                size="lg"
                className="max-sm:px-2"
                aria-label="My listings"
                onClick={() => navigate("/my-listings")}
              >
                <Tags aria-hidden="true" />
                <span className="hidden sm:inline">My listings</span>
              </Button>
              {/* S1 amendment (D-02, 06-05; 06-09 gap closure): the Admin nav
                  item — Gavel + the fixed "Admin" label (no user-generated
                  text rides the button), client-side navigation, the exact
                  Saved/My-listings ghost pattern. ADMIN-conditional: renders
                  only when the session user's role is ADMIN (anonymous and
                  STUDENT sessions render none — no dead click, no admin
                  chrome leak); the D-02 gate stays UX-only, the server's
                  requireAdmin authoritative. Below lg the WHOLE button hides
                  (hidden lg:inline-flex — the identity-button precedent): NO
                  icon-only sub-lg collapse, no sub-lg entry at all — the
                  proven sub-sm five-button width budget stays frozen, and
                  below-lg admins (<1024px) reach /admin by direct URL (the
                  06-05 declared rule, its band widened from <768 to <1024 by
                  this fix). Positioned after My listings before Sell (all nav
                  links precede Sell — the locked 04-05 invariants hold); the
                  lg-band width contract rides the brand's min-w-0 truncate
                  absorber, pinned by the lg-band collapse-contract test in
                  App.test.tsx. Lever record: the shipped threshold joined the
                  labeled cluster at md, and 768px proved tight — measured
                  scrollWidth 786 > 768 with Log out clipped (UAT 2026-11-06)
                  landed on the fallback branch, so the threshold was raised
                  to lg per the UI-SPEC sanction; the md band now renders the
                  seven-item cluster (~688px < 736px available) and the lg
                  band carries all eight (~785px < 1024). */}
              {user?.role === "ADMIN" && (
                <Button
                  variant="ghost"
                  type="button"
                  size="lg"
                  className="hidden lg:inline-flex"
                  onClick={() => navigate("/admin")}
                >
                  <Gavel aria-hidden="true" />
                  <span>Admin</span>
                </Button>
              )}
              {/* S1 member cluster: the accent-filled "Sell an item" CTA leads —
                  posting is the product's primary action; the Phase 2 identity
                  cluster follows intact. Default variant = the accent fill
                  (03-08); the label is re-pinned from "Sell" per 10-UI-SPEC
                  §Copywriting Contract (verb+noun voice) and joins the
                  icon-only-below-sm pattern — the hidden-below-sm span + the
                  aria-label carrying the visible label per WCAG 2.5.3, so the
                  sub-sm cluster shrinks (the sanctioned width-budget
                  improvement); size="lg" rides the h-9 nav-row geometry. */}
              <Button
                type="button"
                size="lg"
                className="max-sm:px-2"
                aria-label="Sell an item"
                onClick={() => navigate("/listings/new")}
              >
                <Plus aria-hidden="true" />
                <span className="hidden sm:inline">Sell an item</span>
              </Button>
              {/* Chrome display-name affordance — the E6-sanctioned profile entry
                  point (02-UAT gap G-2-1 closure): visible chrome composition
                  unchanged, contract copy "Edit profile" carried in the accessible
                  name (suffixed with the displayed identity for WCAG 2.5.3). S1
                  rule 1: hidden below sm — the display-name span is the button's
                  sole content, so the whole ghost button collapses (no empty 32px
                  tap target); sm:inline-flex restores it at >=sm. */}
              <Button
                variant="ghost"
                type="button"
                size="lg"
                className="hidden cursor-pointer sm:inline-flex"
                onClick={() => navigate("/profile")}
                aria-label={`Edit profile: ${user?.displayName ?? user?.email}`}
              >
                <span
                  className="max-w-40 truncate text-sm text-muted-foreground"
                  title={user?.displayName ?? user?.email ?? ""}
                >
                  {user?.displayName ?? user?.email}
                </span>
              </Button>
              {/* The Verified badge is the ink-stamp signature (10-UI-SPEC §1):
                  variant="stamp" (the 2px rounded-xs ink stamp from plan 10-01)
                  + badge-verified-glow + text-primary ink. S1 rule 2: hidden
                  below md (unchanged at >=md) — part of the collapsed identity
                  cluster budget. */}
              <Badge
                variant="stamp"
                className="hidden text-primary badge-verified-glow md:inline-flex"
              >
                <BadgeCheck aria-hidden="true" />
                Verified
              </Badge>
              <Button
                variant="ghost"
                size="lg"
                className="max-sm:px-2"
                onClick={logout}
              >
                Log out
              </Button>
            </>
          ) : (
            // D-03 visitor chrome: full shell + Sign in — browse works login-free.
            <Button
              variant="ghost"
              type="button"
              onClick={() => navigate("/auth")}
            >
              Sign in
            </Button>
          )}
          {/* Theme toggle (THEME-01, Phase 9 unit 3 / UI-SPEC unit 3 row): the
              cluster's far-right member in BOTH branches — after Log out for
              members, after Sign in for visitors (this sits after the status
              ternary, so one copy serves both). Binary light/dark control with
              exactly the two spec-pinned aria-labels (`system` stays a
              store-level preference, never a third button state); Sun shows in
              dark (click -> light), Moon in light. Icon-only size="icon-lg" =
              the 36px row height aligning with the h-9 nav rows (10-UI-SPEC
              §1; the >= 32px target contract still met); the svg inherits
              size-4 from button.tsx's base selector. The flip is imperative
              inside the store's setPreference (event-handler concern) — no
              effect added here (the socket bridge is the root's only effect). */}
          <Button
            variant="ghost"
            type="button"
            size="icon-lg"
            aria-label={
              resolved === "dark"
                ? "Switch to light theme"
                : "Switch to dark theme"
            }
            onClick={() =>
              setPreference(resolved === "dark" ? "light" : "dark")
            }
          >
            {resolved === "dark" ? (
              <Sun aria-hidden="true" />
            ) : (
              <Moon aria-hidden="true" />
            )}
          </Button>
        </div>
      </header>
      <OfflineBanner />
      {children}
    </div>
  );
}

// The Phase 1 walking-skeleton health card, preserved verbatim at /health.
function HealthCard() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ code: string; message: string } | null>(
    null,
  );

  useEffect(() => {
    let cancelled = false;
    fetch("/api/health")
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(
            parseApiError(res.status, await res.text())?.message ??
              `Request failed (status ${res.status})`,
          );
        }
        return healthResponseSchema.parse(await res.json());
      })
      .then((data) => {
        if (!cancelled) setHealth(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError({
            code: "UNREACHABLE",
            message:
              err instanceof Error ? err.message : "Could not reach the server",
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
      <div className="w-full max-w-sm rounded-xl border border-border bg-card p-6 shadow-lg">
        <h1 className="mb-4 font-heading text-xl font-semibold">
          LNMIIT Marketplace
        </h1>
        {loading && <p className="text-sm text-muted-foreground">loading…</p>}
        {error && (
          <p className="text-sm text-destructive">
            error: {error.code} — {error.message}
          </p>
        )}
        {health && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">service</dt>
            <dd>{health.service}</dd>
            <dt className="text-muted-foreground">nodeEnv</dt>
            <dd>{health.nodeEnv}</dd>
            <dt className="text-muted-foreground">port</dt>
            <dd>{health.port}</dd>
            <dt className="text-muted-foreground">db</dt>
            <dd
              className={
                health.dbConnected ? "text-success" : "text-destructive"
              }
            >
              {health.dbConnected ? "connected" : "unreachable"}
            </dd>
          </dl>
        )}
      </div>
    </main>
  );
}

// WR-01 (21-REVIEW): the tree's FIRST ErrorBoundary — pre-phase every route
// lived in the main bundle, so no render-time rejection surface existed (and
// main.tsx renders <App /> bare). Scoped to the landing route ONLY: a chunk
// failure degrades THIS route to the recovery fallback — it must never
// unmount the whole root.
//
// Ownership split (why the route owns the failed state, not the boundary):
// React 19 "recreates the component tree from scratch" through the nearest
// boundary on a mount-time error — a boundary that keeps re-rendering its
// poisoned children remounts fresh into the same cached-rejected lazy, an
// UNOWNED auto-retry loop. So the boundary only REPORTS (getDerivedStateFromError
// stops it re-rendering children; componentDidCatch tells the route), and
// LandingRoute — ABOVE the boundary, its state survives every recreation —
// flips to the recovery fallback. Recovery is user-driven ONLY.
const LANDING_ERROR_HEADING = "Can't reach the marketplace";
const LANDING_ERROR_BODY = "Check your connection and try again.";

// The recovery fallback rides the house ErrorState geometry
// (data-slot="error-state", the page-scope failure surface) with its
// contract copy pair, and the action row carries BOTH affordances the
// no-shell landing needs: "Try again" re-issues the import through
// loadLanding (the cleared record starts a real re-fetch), and the
// "Browse listings" outline CTA escapes to /browse — the landing is OUTSIDE
// AppShell, so unlike the 404 (whose shell nav stays reachable) this
// fallback is the whole route: without the CTA the visitor is trapped.
function LandingRecoveryFallback({ onRetry }: { onRetry: () => void }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
      <ErrorState
        heading={LANDING_ERROR_HEADING}
        body={LANDING_ERROR_BODY}
        action={
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button type="button" size="lg" onClick={onRetry}>
              Try again
            </Button>
            <Link
              to="/browse"
              className={buttonVariants({ size: "lg", variant: "outline" })}
            >
              Browse listings
            </Link>
          </div>
        }
      />
    </main>
  );
}

class LandingErrorBoundary extends Component<
  { children: ReactNode; onError: () => void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    // NEVER re-render the poisoned children (a fresh recreation would throw
    // again) — the route's onError swap owns what renders next.
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    if (this.state.failed) return null;
    return this.props.children;
  }
}

// The landing route element (WR-01): one boundary + one lazy PER ATTEMPT.
// A rejected lazy is unrecoverable in place — React caches the rejection on
// the lazy type, so every re-render re-throws it — and a retry swaps in a
// FRESH lazy whose loader re-invokes loadLanding (which the cleared record
// turns into a real re-fetch). Navigating away from / and back remounts this
// route too (fresh attempt state), so the same recovery applies to
// navigation retries.
function LandingRoute() {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  // The per-attempt lazy lives in state: the lazy useState initializer mints
  // ONE instance per mount (navigating away and back remounts this route, so
  // a rejected attempt never survives navigation), and the retry handler
  // swaps in a fresh instance — component creation in an event handler, not
  // during render (the react-hooks static-components rule; a hook-held
  // component type remounts the subtree when it changes, which IS the
  // per-attempt remount).
  const [LazyLanding, setLazyLanding] = useState(makeLandingLazy);

  if (failed) {
    return (
      <LandingRecoveryFallback
        onRetry={() => {
          // Re-issue NOW: the cleared record starts the fresh import
          // immediately, so the remounted lazy shares the in-flight attempt
          // instead of starting another one after its mount.
          void loadLanding().catch(() => {});
          setLazyLanding(makeLandingLazy());
          setAttempt((n) => n + 1);
          setFailed(false);
        }}
      />
    );
  }

  return (
    <LandingErrorBoundary key={attempt} onError={() => setFailed(true)}>
      <Suspense fallback={null}>
        <LazyLanding />
      </Suspense>
    </LandingErrorBoundary>
  );
}

// Routed shell (D-03 route split; 21-01 LAND-07 route arrangement): splash
// while the boot /me resolves (UI-SPEC E1), auth routes public, the landing
// at `/` public standalone (outside the shell), browse routes (`/browse`,
// `/listings/:slug`, and the `*` fallback) open to anonymous — DISC-01
// login-free browsing; /profile and the posting routes
// (/listings/new, /listings/:slug/edit — 03-08; /my-listings — 03-06) keep the
// (UX-only) RequireAuth guard — the server re-checks everything.
export function App() {
  const queryClient = useQueryClient();
  useSessionBootstrap();
  const status = useSession((s) => s.status);

  // Socket bridge (05-06): the phase's single socket entry point, mounted ONCE
  // at the root so every chat surface shares the live fan-out + presence
  // connection (Phase 6 takedown notifications reuse the same emitter/server
  // layer server-side). Session-driven lifecycle inside: authenticated ->
  // connect, anonymous -> disconnect. The effect returns the bridge cleanup.
  useEffect(() => initSocketBridge(queryClient), [queryClient]);

  // Theme-color meta boot adoption (THEME-01, WR-02 review fix): the
  // pre-paint script owns first paint and leaves the static dark meta
  // untouched on light boots, and the theme store's module init must stay
  // DOM-write-free (it executes under every App test) — so the catch-up
  // rides a second mount-once effect here (same idiom as the bridge above;
  // supersedes SP-7's "root's single effect" for this review-directed sync).
  // A light boot's static dark meta is corrected to the resolved theme's
  // fixed THEME_COLOR literal right after first paint; write is idempotent.
  useEffect(() => initThemeColorMeta(), []);

  // Boot gate: the splash covers EVERYTHING until the initial /me resolves —
  // never the logged-out UI, never a flash (UI-SPEC E1).
  if (status === "loading") return <Splash />;

  return (
    <Routes>
      <Route path="/auth" element={<RequestOtpScreen />} />
      <Route path="/auth/verify" element={<VerifyOtpScreen />} />
      <Route path="/auth/profile" element={<CompleteProfileScreen />} />
      <Route path="/health" element={<HealthCard />} />
      {/* Safety tips (S-safety, D-14/D-15, 06-04): public static content —
          NO RequireAuth (D-15), the detail route's anonymous-capable shape.
          Zero fetch, no data states; discoverability is the two risk-moment
          links (room header + detail seller strip) + direct URL — no shell
          nav item. */}
      <Route
        path="/safety"
        element={
          <AppShell>
            <SafetyPage />
          </AppShell>
        }
      />
      {/* The public landing (LAND-07, 21-01): the root path serves the lazy
          LandingPage OUTSIDE AppShell and RequireAuth — standalone layout,
          session-aware CTAs only. WR-01: the route owns its failure recovery
          (LandingRoute above — the route-scoped boundary + the per-attempt
          lazy). Suspense fallback renders NOTHING: no skeleton, no spinner,
          no new loading chrome for a static page (UI-SPEC lazy-chunk row);
          the chunk is pre-warmed during the splash window (the documented
          prefetch line above the component). */}
      <Route path="/" element={<LandingRoute />} />
      {/* Member feed (LAND-07, 21-01): the feed moves to /browse inside the
          shell — the root path is the landing's. Every feed-semantic call
          site (Logo default, 404 CTA, admin-gate redirect, chats/favorites
          empty-state CTAs, detail gone-state/post-delete/breadcrumb, form
          conflict-state CTA) re-targets /browse in this plan's commits. */}
      <Route
        path="/browse"
        element={
          <AppShell>
            <FeedPage />
          </AppShell>
        }
      />
      {/* Listing detail (S3, D-03): anonymous-capable — NO RequireAuth wrapper;
          the server 404s missing/tombstoned/non-AVAILABLE slugs and the page
          renders the no-longer-available state (T-03-17). */}
      <Route
        path="/listings/:slug"
        element={
          <AppShell>
            <ListingDetailPage />
          </AppShell>
        }
      />
      <Route
        path="/profile"
        element={
          <RequireAuth>
            <AppShell>
              <ProfileScreen />
            </AppShell>
          </RequireAuth>
        }
      />
      {/* Posting routes (D-03 final state): RequireAuth is the UX-only guard —
          the server re-checks everything (03-05 requireAuth on POST/PUT). */}
      <Route
        path="/listings/new"
        element={
          <RequireAuth>
            <AppShell>
              <ListingFormPage mode="create" />
            </AppShell>
          </RequireAuth>
        }
      />
      <Route
        path="/listings/:slug/edit"
        element={
          <RequireAuth>
            <AppShell>
              <ListingFormPage mode="edit" />
            </AppShell>
          </RequireAuth>
        }
      />
      {/* My-listings hub (S5, 03-06): the LIST-02/03 management surface —
          RequireAuth per the S5 access contract. */}
      <Route
        path="/my-listings"
        element={
          <RequireAuth>
            <AppShell>
              <MyListingsPage />
            </AppShell>
          </RequireAuth>
        }
      />
      {/* Saved-items hub (S6, 04-05, FAV-02): RequireAuth is the UX-only guard
          (the server re-checks session identity on /api/favorites). */}
      <Route
        path="/favorites"
        element={
          <RequireAuth>
            <AppShell>
              <FavoritesPage />
            </AppShell>
          </RequireAuth>
        }
      />
      {/* Chats hub + room (S7/S8, 05-04 D-10/D-12): RequireAuth is the UX-only
          guard (the server re-checks identity AND room membership on
          /api/chats). /chats/:roomId is the D-15 email deep-link target — the
          S9 from-carry returns a logged-out visitor here after sign-in. The
          socket bridge (05-06) mounts at this App level alongside these routes
          so both chat surfaces share the live fan-out + presence connection. */}
      <Route
        path="/chats"
        element={
          <RequireAuth>
            <AppShell>
              <ChatsHubPage />
            </AppShell>
          </RequireAuth>
        }
      />
      <Route
        path="/chats/:roomId"
        element={
          <RequireAuth>
            <AppShell>
              <ChatRoomPage />
            </AppShell>
          </RequireAuth>
        }
      />
      {/* Moderation queue (S-admin, 06-05, SAFE-02): RequireAuth (UX-only) +
          the AdminRoleGate — a session whose role is not ADMIN redirects to
          /browse (21-01 LAND-07 re-target; no dashboard shell, no 403 flash);
          the server's requireAdmin stays
          authoritative and any admin-API 403 mounts the page's alert slot. */}
      <Route
        path="/admin"
        element={
          <RequireAuth>
            <AdminRoleGate>
              <AppShell>
                <AdminQueuePage />
              </AppShell>
            </AdminRoleGate>
          </RequireAuth>
        }
      />
      <Route
        path="*"
        element={
          <AppShell>
            <NotFoundPage />
          </AppShell>
        }
      />
    </Routes>
  );
}
