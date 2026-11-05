import {
  adminQueueRowSchema,
  reportAckSchema,
  type AdminQueueRow,
} from "@lnm/shared";
import { apiFetch } from "./apiFetch";
import { parseApiError } from "./apiError";

// Admin client API (SAFE-02/03 client half, 06-05): four thin functions riding
// apiFetch — the same shared-schema-parse-in-every-call discipline as
// reportsApi/useFavorites/chatsApi (the server 06-02 wire: GET /api/admin/reports,
// POST /api/admin/reports/:id/dismiss, POST /api/admin/listings/:id/takedown,
// POST /api/admin/users/:id/ban). No caching logic lives here — query wiring
// (the ["admin","reports"] key and the mutation invalidation loop) lives in the
// consuming components, so queue rows/stamps/404 states always flip from REST
// server truth (never an optimistic flip).
// Every call crosses the server's router-level requireAuth()+requireAdmin()
// chain — the client role gate is UX-only (D-02); a 403 surfaces as AdminApiError
// and mounts the queue's destructive alert slot.

// Copywriting Contract row (binding) — the network fallback for unparseable
// failures (per-file convention).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";

/** Failure carrying the HTTP status so the 403 slot renders the server's
 * requireAdmin message verbatim (the ReportApiError/DetailFetchError pattern). */
export class AdminApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "AdminApiError";
    this.status = status;
  }
}

/**
 * The moderation queue read (SAFE-02): GET /api/admin/reports — OPEN and
 * resolved reports together, newest-first (server order), capped at 100
 * server-side. Every row parses through the shared adminQueueRowSchema; a
 * seller-deleted target still arrives with live:false (the evidence view).
 */
export async function fetchAdminQueue(): Promise<AdminQueueRow[]> {
  const res = await apiFetch("/api/admin/reports");
  if (!res.ok) {
    throw new AdminApiError(
      res.status,
      parseApiError(res.status, await res.text())?.message ??
        NETWORK_ERROR_COPY,
    );
  }
  const body: unknown = await res.json();
  return adminQueueRowSchema.array().parse(body);
}

/**
 * Take down a listing (SAFE-03/D-09): POST /api/admin/listings/:id/takedown —
 * the server's ONE bounded transaction (tombstone + moderatedAt marker + audit
 * row + SYSTEM-note fan-out + OPEN-report flip); seller email and per-room
 * chat:refresh are post-commit best-effort there. The optional note stays in
 * the D-04 audit log. Parses the ok ack.
 */
export async function takedownListing(
  listingId: string,
  note?: string,
): Promise<void> {
  const res = await apiFetch(`/api/admin/listings/${listingId}/takedown`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(note === undefined ? {} : { note }),
  });
  if (!res.ok) {
    throw new AdminApiError(
      res.status,
      parseApiError(res.status, await res.text())?.message ??
        NETWORK_ERROR_COPY,
    );
  }
  reportAckSchema.parse(await res.json());
}

/**
 * Ban a user (SAFE-03/D-10): POST /api/admin/users/:id/ban — the server's ONE
 * bounded transaction (bannedAt + tokenVersion increment + refresh purge +
 * audit row + USER-report flip); sessions die via tokenVersion, listings stay
 * live (D-11). Self/admin targets 409 server-side (Pitfall 2) regardless of
 * the client-side button suppression. Parses the ok ack.
 */
export async function banUser(userId: string, note?: string): Promise<void> {
  const res = await apiFetch(`/api/admin/users/${userId}/ban`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(note === undefined ? {} : { note }),
  });
  if (!res.ok) {
    throw new AdminApiError(
      res.status,
      parseApiError(res.status, await res.text())?.message ??
        NETWORK_ERROR_COPY,
    );
  }
  reportAckSchema.parse(await res.json());
}

/**
 * Dismiss a report (SAFE-02): POST /api/admin/reports/:id/dismiss — flips ONLY
 * an OPEN report (re-dismiss 409s) and writes its DISMISSED audit row in the
 * same transaction. No confirmation (the frictionless queue outcome). Parses
 * the ok ack.
 */
export async function dismissReport(reportId: string): Promise<void> {
  const res = await apiFetch(`/api/admin/reports/${reportId}/dismiss`, {
    method: "POST",
  });
  if (!res.ok) {
    throw new AdminApiError(
      res.status,
      parseApiError(res.status, await res.text())?.message ??
        NETWORK_ERROR_COPY,
    );
  }
  reportAckSchema.parse(await res.json());
}
