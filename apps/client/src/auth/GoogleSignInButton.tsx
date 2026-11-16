import { isSafeReturnPath } from "@lnm/shared";

// The Google door (AUTH-06 client attach leg, 17-01): a full-width reserved
// 336x40 slot whose FIRST PAINT is the brand-token fallback anchor (D-01/D-02).
// The anchor is BOTH the loading affordance and the script-failure state — no
// separate skeleton exists (D-02); the GIS renderButton swap replaces the
// container's content behind this same slot (added by the later GIS task).
//
// Click contract (research Pattern 2): a FULL-PAGE navigation to the Phase 16
// start route — window.location.assign only; the JSON fetch helper is never
// involved (this is a 302 chain, not a JSON endpoint). The carried `from` rides opaquely (S9
// discipline) and is gated at this consumer by the ONE shared hardened
// validator — no client-local copy (T-17-01 client attach leg; the server
// re-validates at embed, google.auth.service.ts:103). Junk or absent `from`
// yields the bare start URL (fail closed).
//
// Styling is the CONTAINER only — the GIS-rendered button (once swapped in) is
// Google-owned fixed geometry (UI-SPEC standing rule 2). The anchor's colors
// ride the --g-* custom properties declared in index.css (the phase's only
// sanctioned new color literals — never inline hex here, tokenHygiene gate).
// No hover/press styling: the full-page navigation IS the click feedback.

interface GoogleSignInButtonProps {
  /** The RequireAuth-carried return path, opaque — validated only here. */
  from?: unknown;
}

function startGoogleFlow(from: unknown): void {
  const suffix = isSafeReturnPath(from)
    ? `?from=${encodeURIComponent(from)}`
    : "";
  window.location.assign(`/api/auth/google/start${suffix}`);
}

export function GoogleSignInButton({ from }: GoogleSignInButtonProps) {
  return (
    <div data-slot="google-signin" className="flex h-10 w-full">
      <button
        type="button"
        data-slot="google-signin-fallback"
        onClick={() => startGoogleFlow(from)}
        className="flex h-10 w-full items-center justify-center gap-2.5 rounded-lg border border-(--g-button-stroke) bg-(--g-button-fill) px-3 text-sm font-medium text-(--g-button-ink)"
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
    </div>
  );
}
