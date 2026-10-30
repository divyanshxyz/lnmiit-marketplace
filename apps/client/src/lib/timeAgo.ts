// Time-ago ladder (UI-SPEC Copywriting Contract, binding): "just now" (<60s),
// "{n}m ago" (<60m), "{n}h ago" (<24h), "{n}d ago" (<7d), "{n}w ago" (≤4 — the
// rung covers up to 28 full days; 29d+ renders "on {D MMM}", pinned by the plan's
// unit tests). The date rung formats day + short month via Intl "en-IN"
// ("on 12 Aug"). Pure util — batchLabel style: single export, no dependencies.
export function timeAgo(iso: string, now = Date.now()): string {
  const then = new Date(iso).getTime();
  const seconds = Math.max(0, Math.floor((now - then) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  if (days <= 28) return `${Math.floor(days / 7)}w ago`;
  return `on ${new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
  }).format(then)}`;
}
