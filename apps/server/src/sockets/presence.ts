// In-memory presence (CHAT-04/D-14, 05-03; RESEARCH Pattern 5): a user is online IFF
// they have at least ONE live Socket.io connection — one lookup in this Map, ZERO Redis
// commands (WORK-04 budget discipline; D-14 literal). Multi-tab counts ONCE because the
// value is a Set of socket ids: the online bit flips only on the 0→1 and 1→0 socket-count
// transitions, which addSocket/removeSocket report as their return booleans — the exact
// contract handlers.ts (transition-only presence:update broadcasts) and 05-05's offline
// check (the notify path's presence-Map miss) both consume.
//
// Single process makes this Map authoritative (ARCHITECTURE.md topology); it DIES with
// the process by design — the Map is ephemeral best-effort state, and clients re-announce
// on reconnect (every reconnect is a fresh handshake + connection handler run), so dots
// self-heal after a restart. Presence is advisory UI only — no business decision consumes
// it except CHAT-05's offline check, which is per-process by the same definition.

const presence = new Map<string, Set<string>>();

/**
 * D-14 lookup: true iff the user has at least one live socket. A never-seen userId
 * answers false — the offline miss CHAT-05's notify path makes (zero Redis).
 */
export function online(userId: string): boolean {
  const sockets = presence.get(userId);
  return sockets !== undefined && sockets.size > 0;
}

/**
 * Register one live socket. Returns true ONLY on the 0→1 transition (the user's first
 * live socket — the moment the online dot flips on); second tabs join the Set silently.
 */
export function addSocket(userId: string, socketId: string): boolean {
  let sockets = presence.get(userId);
  if (!sockets) {
    sockets = new Set();
    presence.set(userId, sockets);
  }
  const wentOnline = sockets.size === 0;
  sockets.add(socketId);
  return wentOnline;
}

/**
 * Deregister one socket (the disconnect handler). Returns true ONLY on the 1→0
 * transition — the LAST tab/socket closing; a second tab's departure returns false.
 * An unknown socketId is a safe no-op returning false (never a phantom 1→0).
 */
export function removeSocket(userId: string, socketId: string): boolean {
  const sockets = presence.get(userId);
  if (!sockets || !sockets.delete(socketId)) {
    return false;
  }
  const wentOffline = sockets.size === 0;
  if (wentOffline) {
    presence.delete(userId); // keep the Map tidy — an empty Set IS offline
  }
  return wentOffline;
}

/** Test-only wipe (presence.test.ts runs between suite files in a fresh module registry). */
export function resetForTests(): void {
  presence.clear();
}
