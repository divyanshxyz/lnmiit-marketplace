import { isSafeReturnPath } from "@lnm/shared";
import { useEffect, useRef, useState } from "react";
import { useTheme } from "../stores/theme";

// The Google door (AUTH-06 client attach leg, 17-01): a full-width reserved
// 336x40 slot whose FIRST PAINT is the brand-token fallback anchor (D-01/D-02).
// The anchor is BOTH the loading affordance and the script-failure state — no
// separate skeleton exists (D-02). When VITE_GOOGLE_CLIENT_ID is present, the
// GIS loader swaps Google's own renderButton into a DEDICATED UNMANAGED inner
// div — the google-signin-target seam — and the fallback anchor is a SIBLING
// of that div, toggled declaratively via hidden (never unmounted).
//
// DOM-ownership discipline (G-17-1, closed by 17-04): the REAL GIS renderButton
// imperatively CLEARS the element it receives and appends its own node —
// field-diagnosed 2026-11-20 (17-UAT): the clear gutted the React-managed
// fallback, then the setGisReady(true) commit threw NotFoundError and React
// unmounted the whole root — /auth rendered BLANK in real browsers. The
// structure therefore holds three invariants: (a) renderButton is handed ONLY
// the target div, whose children React never manages — whatever the script
// does inside it cannot touch a React-managed node, so no commit can throw;
// (b) the fallback is an always-mounted hidden-toggled sibling, never deleted
// from the tree; (c) NO pre-renderButton DOM clear exists anywhere in the swap
// effect. Theme flips re-issue renderButton into the SAME target div — the
// real script's self-clear re-renders single-surface (18-REVIEW WR-01 resolved
// structurally).
//
// Click contract (research Pattern 2): a FULL-PAGE navigation to the Phase 16
// start route — window.location.assign only; the JSON fetch helper is never
// involved (this is a 302 chain, not a JSON endpoint). The carried `from` rides
// opaquely (S9 discipline) and is gated at this consumer by the ONE shared
// hardened validator — no client-local copy (T-17-01 client attach leg; the
// server re-validates at embed, google.auth.service.ts:103). Junk or absent
// `from` yields the bare start URL (fail closed).
//
// Capture overlay (G-17-2, closed by 17-05): field-diagnosed 2026-11-21
// (17-UAT, two independent browsers), the LIVE GIS build opens its OWN flow on
// button click — a chooser popup plus an id_token sign-in popup — even with
// only the click listener configured (the 17-RESEARCH premise "the click
// listener initiates no GIS flow" is refuted; the popups dead-end and in Edge
// stick on a blank transform page). While the swap has succeeded, a
// transparent, keyboard-accessible, React-managed overlay therefore sits ABOVE
// the unmanaged target — the container's last child, absolutely positioned
// over the identical reserved lane — and intercepts every pointer event before
// Google's iframe can receive one, then drives the SAME startGoogleFlow
// navigation. It carries the interactive button role and the accessible name
// because the iframe's own accessibility is unreachable cross-origin; the
// click listener stays wired as the defense-in-depth belt driving the same
// navigation if GIS's surface ever receives a click anyway. Pre-swap the
// overlay is absent and the visible fallback handles its own clicks natively.
//
// Styling is the CONTAINER only — the GIS-rendered button is Google-owned fixed
// geometry (UI-SPEC standing rule 2): no CSS/filter overrides inside it, ever.
// The anchor's colors ride the --g-* custom properties declared in index.css
// (the phase's only sanctioned new color literals — never inline hex here,
// tokenHygiene gate). No hover/press styling: the full-page navigation IS the
// click feedback.

// Minimal structural surface of the GIS API this component touches — the
// official google.accounts.id members (js-reference), stubbed as plain objects
// in tests (Pitfall 7: NEVER inject the real script in jsdom).
interface GsiIdApi {
  initialize(config: { client_id: string }): void;
  renderButton(
    container: HTMLElement,
    config: {
      text?: string;
      theme?: string;
      size?: string;
      width?: string;
      locale?: string;
      click_listener?: () => void;
    },
  ): void;
}

interface GsiWindow {
  google?: { accounts?: { id?: GsiIdApi } };
}

function gsiApi(): GsiIdApi | undefined {
  return (window as unknown as GsiWindow).google?.accounts?.id;
}

// --- The GIS loader singleton (research Pattern 1; socket.ts discipline) ---
// Module-scoped singleton promise: created once per page, keyed so remounts
// reuse the in-flight/load result — never re-injecting the script element and
// never re-calling initialize (Pitfall 3: initialize resets config on every
// call; re-calls from effect re-runs would reset the button's behavior).
// initialize lives HERE, inside the singleton — never inside the component
// effect.
//
// Detection is onerror + bounded timeout + window.google?.accounts?.id
// feature-detect — never iframe scraping (Don't-Hand-Roll). Any failure mode
// (blocked script, offline, timeout, missing API) REJECTS: the component does
// nothing and the fallback anchor simply stays (D-01 — the door never
// dead-ends). A rejected load clears the singleton and removes the dead
// element so a future mount can retry cleanly; a resolved load is cached for
// the page's lifetime.

const GSI_SCRIPT_ID = "gsi-client-script";
const GSI_SCRIPT_SRC = "https://accounts.google.com/gsi/client";
const GSI_LOAD_TIMEOUT_MS = 8000;

let gsiLoaderPromise: Promise<GsiIdApi> | null = null;
let gsiInitialized = false;

function loadGsi(clientId: string): Promise<GsiIdApi> {
  gsiLoaderPromise ??= (async () => {
    // Feature-detect an already-loaded API first (script present from an
    // earlier page load): never re-inject, and initialize stays single-call.
    const present = gsiApi();
    if (present) {
      if (!gsiInitialized) {
        present.initialize({ client_id: clientId });
        gsiInitialized = true;
      }
      return present;
    }

    return new Promise<GsiIdApi>((resolve, reject) => {
      let settled = false;
      const finish = (run: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        run();
      };

      // Idempotent injection: a stale/dead element under our constant id is
      // removed before a fresh attempt (only reachable after a module
      // re-execution — the singleton normally guards this path).
      document.getElementById(GSI_SCRIPT_ID)?.remove();
      const script = document.createElement("script");
      script.id = GSI_SCRIPT_ID;
      script.src = GSI_SCRIPT_SRC;
      script.async = true;
      script.defer = true;

      const timer = setTimeout(() => {
        finish(() => {
          script.remove();
          gsiLoaderPromise = null; // bounded-timeout rejection is retryable
          reject(
            new Error(
              `GIS script did not load within ${GSI_LOAD_TIMEOUT_MS}ms — serving the fallback door`,
            ),
          );
        });
      }, GSI_LOAD_TIMEOUT_MS);

      script.onload = () => {
        finish(() => {
          const api = gsiApi();
          if (!api) {
            gsiLoaderPromise = null;
            reject(
              new Error(
                "GIS script loaded without the google.accounts.id API — serving the fallback door",
              ),
            );
            return;
          }
          // initialize EXACTLY ONCE per page — no credential callback, no
          // login-URI option, no One Tap prompt call, no FedCM button-UX
          // override: GIS initiates NO flow this phase (all deferred/out of
          // scope); the button is purely the branded click affordance.
          if (!gsiInitialized) {
            api.initialize({ client_id: clientId });
            gsiInitialized = true;
          }
          resolve(api);
        });
      };
      script.onerror = () => {
        finish(() => {
          script.remove();
          gsiLoaderPromise = null; // blocked-script rejection is retryable
          reject(
            new Error(
              "GIS script failed to load (blocked or offline) — serving the fallback door",
            ),
          );
        });
      };

      document.head.appendChild(script);
    });
  })();
  return gsiLoaderPromise;
}

// The Phase 16 route contract: a full-page 302 chain, never a JSON endpoint.
function startGoogleFlow(from: unknown): void {
  const suffix = isSafeReturnPath(from)
    ? `?from=${encodeURIComponent(from)}`
    : "";
  window.location.assign(`/api/auth/google/start${suffix}`);
}

interface GoogleSignInButtonProps {
  /** The RequireAuth-carried return path, opaque — validated only here. */
  from?: unknown;
}

export function GoogleSignInButton({ from }: GoogleSignInButtonProps) {
  // The renderButton host (G-17-1): a DEDICATED inner div whose children React
  // NEVER manages. The outer container keeps data-slot="google-signin" and
  // carries NO ref — exactly one ref exists, on the target div.
  const targetRef = useRef<HTMLDivElement>(null);
  // D-16 fix 1 (17-REVIEW WR-01): the declarative restore flag. False keeps
  // the fallback anchor mounted AND visible (first paint, failed swap,
  // partial API); true only AFTER renderButton returns successfully — since
  // G-17-1 the fallback is never unmounted: it stays an always-mounted
  // hidden-toggled sibling (hidden = display:none via preflight, role-absent).
  const [gisReady, setGisReady] = useState(false);
  const resolved = useTheme((s) => s.resolved);
  // Public OAuth identifier by design (the secret stays server-only) — absent
  // env means the GIS lane is INERT: no script injection, no throw (deliberate
  // graceful degradation, NOT cloudinary's throw idiom — the fallback anchor
  // serves the door and the server lands `unavailable`).
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;

  // The swap effect: when the env is present and the loader resolves,
  // renderButton with the exact UI-SPEC config into the UNMANAGED target div.
  // Re-runs on theme flips — renderButton is re-issued with the new theme into
  // the SAME target div: the real script clears its container itself (the
  // G-17-1 field diagnosis), so the re-issue re-renders single-surface —
  // 18-REVIEW WR-01's append-vs-replace concern is resolved structurally,
  // because the target's children are never React-managed. On rejection the
  // fallback simply stays visible (D-01).
  //
  // D-16 fix 1 (17-REVIEW WR-01): the API shape is guarded BEFORE any DOM
  // mutation. gsiApi() feature-detection proves only that
  // window.google.accounts.id exists — a partial/foreign API without a
  // callable renderButton returns early (the fallback stays; the door never
  // empties). No pre-renderButton DOM clear exists: the real renderButton
  // clears/appends its own node imperatively (the G-17-1 field diagnosis) —
  // which is exactly why it is handed the unmanaged target div whose children
  // React never manages, so no React commit can ever conflict with its
  // writes. gisReady flips only AFTER renderButton returns — the fallback
  // hides declaratively on success and re-shows declaratively on failure.
  useEffect(() => {
    if (!clientId || !targetRef.current) return;
    let cancelled = false;
    loadGsi(clientId)
      .then((api) => {
        if (cancelled || !targetRef.current) return;
        if (typeof api.renderButton !== "function") return; // keep the fallback
        api.renderButton(targetRef.current, {
          text: "continue_with",
          theme: resolved === "dark" ? "outline_dark" : "outline",
          size: "large",
          // D-16 fix 2 (17-UI-REVIEW fix 1): the target-measured clamp —
          // the Google-owned 336px iframe must not spill out of a narrower
          // lane (279px CardContent column at a 375px viewport). Official
          // 400px max respected (336 is this door's max); no invented floor.
          // The target div's lane is identical to the outer container's (a
          // w-full child of the same reserved h-10 lane), so the measurement
          // the clamp reads is unchanged by the G-17-1 restructure.
          width: String(Math.min(336, targetRef.current.clientWidth)),
          locale: "en",
          click_listener: () => startGoogleFlow(from),
        });
        if (!cancelled) setGisReady(true); // only AFTER renderButton succeeded
      })
      .catch((reason: unknown) => {
        // D-16 fix 3 (17-UI-REVIEW fix 2): the typed loader Errors (timeout /
        // blocked script / missing API) surface on the console —
        // 17-USER-SETUP.md:112's contingency checks the browser console for
        // the loader's diagnostics. The anchor-stays behavior is unchanged:
        // the rejection keeps the fallback anchor serving the door (D-01).
        console.warn(reason);
      });
    return () => {
      cancelled = true;
    };
  }, [clientId, resolved, from]);

  return (
    <div data-slot="google-signin" className="relative grid h-10 w-full">
      {/* The renderButton host (G-17-1): the real GIS script imperatively
          clears/appends inside the element it is handed, so it receives this
          dedicated inner div whose children React NEVER manages — no React
          commit can ever throw removeChild against Google's writes. NO React
          children, ever, and no pre-renderButton clear anywhere. */}
      <div
        ref={targetRef}
        data-slot="google-signin-target"
        className="col-start-1 row-start-1 h-10 w-full"
      />
      {/* The fallback anchor (D-01/D-02): an ALWAYS-MOUNTED sibling of the
          target — never its child — sharing the same grid cell so the reserved
          336x40 lane serves whichever surface is active with zero shift. The
          hidden toggle (bound to gisReady) is declarative: first paint shows
          it, the successful swap hides it, a failed swap re-shows it — it is
          never
          deleted from the tree (G-17-1). Tailwind 4 preflight's [hidden]
          { display: none !important } makes the toggle win over the anchor's
          display classes. */}
      <button
        type="button"
        data-slot="google-signin-fallback"
        hidden={gisReady}
        onClick={() => startGoogleFlow(from)}
        className="col-start-1 row-start-1 flex h-10 w-full items-center justify-center gap-2.5 rounded-lg border border-(--g-button-stroke) bg-(--g-button-fill) px-3 text-sm font-medium text-(--g-button-ink)"
      >
        <img
          src="/assets/google-g.svg"
          alt=""
          width={20}
          height={20}
          aria-hidden="true"
        />
        Continue with Google
      </button>
      {/* The capture overlay (G-17-2, closed by 17-05): while the swap has
          succeeded, this transparent, keyboard-accessible, React-managed
          overlay is the container's LAST child — a positioned element paints
          above the in-flow target and the hidden fallback in the same stacking
          context, so no z-index arms race exists — and owns every pointer
          event over the branded button: Google's cross-origin iframe never
          receives one, so GIS's own dead-ending chooser + id_token transform
          popups never open (the 17-RESEARCH premise refuted, 17-UAT
          G-17-2). Click, Enter, and Space all drive the SAME startGoogleFlow
          navigation; the interactive button role and accessible name live
          here because the iframe's own accessibility is unreachable
          cross-origin. It is NEVER a child of the target div and never
          replaces the fallback — fully React-owned, so it persists untouched
          across renderButton re-issues (theme flips), while the click
          listener stays wired as the defense-in-depth belt driving the same
          navigation if GIS's surface ever receives a click anyway. Its
          className carries positioning utilities ONLY — transparency IS the
          fix, the GIS button stays pixel-identical. Pre-swap it is absent
          (conditionally rendered) and the visible fallback handles its own
          clicks natively. */}
      {gisReady && (
        <div
          data-slot="google-signin-overlay"
          role="button"
          tabIndex={0}
          aria-label="Continue with Google"
          onClick={() => startGoogleFlow(from)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              startGoogleFlow(from);
            }
          }}
          className="absolute inset-0 cursor-pointer"
        />
      )}
    </div>
  );
}
