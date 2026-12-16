import { WifiOff } from "lucide-react";
import { useIsOffline } from "../lib/useOffline";

// STATES-03 (19-02): the shell's offline strip. AppShell renders it strictly
// between </header> and {children}, so every AppShell route (feed, detail,
// sell, profile, my-listings, saved, chats hub AND room, admin, safety) shows
// it while the browser is offline; the standalone auth screens and /health
// render no banner — no shell, by design (auth requires the network anyway).
// The strip mirrors the room's own ConnectionBanner idiom
// (ChatRoomPage.tsx:315-326: conditional null-return while connected,
// role="status", border-b + px-4 py-2 text-sm strip rhythm) with WARNING
// inks instead of muted — network truth vs socket truth, so while offline
// BOTH strips may co-exist in the room (two layers, two inks, by design).
// `sticky top-14 z-30` is correct ONLY because the shell header is exactly
// `sticky top-0 z-40 flex h-14` (App.tsx) — the strip stacks under it and
// above page content; it never blocks interaction (no pointer handlers,
// in-flow sticky) and the in-flow appearance/disappearance shift is accepted
// (an environment truth, not a data swap — 19-UI-SPEC §1). The copy names
// the state + the implication; reconnect is automatic, so no action verb,
// no CTA. The offline truth comes from the ONE source, useIsOffline
// (useSyncExternalStore over onlineManager) — this component never reads
// the browser flag. Single export per file (react-refresh
// /only-export-components is warn tree-wide, lint runs --max-warnings 0).

// Copywriting Contract row (binding — 19-UI-SPEC): the banner copy. The
// apostrophe is U+2019 (the &rsquo; entity's glyph per the research
// snippet); the sentence's trailing period is kept.
const BANNER_COPY = "You’re offline. Some things may be out of date.";

export function OfflineBanner() {
  const isOffline = useIsOffline();
  if (!isOffline) return null; // conditional-render house rule: no shell while online
  return (
    <div
      role="status"
      className="sticky top-14 z-30 flex shrink-0 items-center gap-2 border-b border-warning/30 bg-background px-4 py-2 text-sm text-warning before:pointer-events-none before:absolute before:inset-0 before:bg-warning/10"
    >
      <WifiOff aria-hidden="true" className="relative size-4 shrink-0" />
      <p className="relative">{BANNER_COPY}</p>
    </div>
  );
}
