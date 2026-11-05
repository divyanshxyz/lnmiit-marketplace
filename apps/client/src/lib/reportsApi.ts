import {
  openReportStateSchema,
  reportAckSchema,
  type OpenReportState,
  type ReportInput,
} from "@lnm/shared";
import { apiFetch } from "./apiFetch";
import { parseApiError } from "./apiError";

// Reports client API (SAFE-01, 06-04 Task 1): two thin functions riding apiFetch
// — the same shared-schema-parse-in-every-call discipline as useFavorites/
// chatsApi (the server 06-01 wire: POST /api/reports, GET /api/reports/state).
// No caching logic lives here — query wiring (the ["reports","state",target]
// keys and the invalidation loop) lives in the consuming components, so the
// "Reported" trigger state stays server-reported (D-08 — never client-derived).

// Copywriting Contract row (binding) — the network fallback for unparseable
// failures (per-file convention).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";

/** The report target discriminator (LISTING | USER) — derived from the shared
 * input schema so the shared package stays the sole owner of the value set. */
export type ReportTargetType = ReportInput["targetType"];

/** Failure carrying the HTTP status so the dialog can branch the 429
 * rate-limit copy (the ChatApiError/DetailFetchError pattern). */
export class ReportApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ReportApiError";
    this.status = status;
  }
}

/**
 * Submit a report (SAFE-01/D-05/D-06): POST /api/reports with the structured
 * body — the shared schema re-validates at the server edge. A duplicate while
 * the case is still OPEN is idempotent success (the server's P2002 swallow),
 * so the ack is always 200 { ok: true }. Throws ReportApiError (status kept
 * for the dialog's 429 branch); a thrown fetch propagates (network down).
 */
export async function submitReport(input: ReportInput): Promise<void> {
  const res = await apiFetch("/api/reports", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw new ReportApiError(
      res.status,
      parseApiError(res.status, await res.text())?.message ??
        NETWORK_ERROR_COPY,
    );
  }
  reportAckSchema.parse(await res.json());
}

/**
 * The server-reported open-report truth for ONE target (D-08): GET
 * /api/reports/state?targetType=…&targetId=… — answers only for the CALLER's
 * own report, so no reporter id rides the wire. The "Reported" trigger state
 * re-arms from this read (ACTIONED/DISMISSED → open: false) — never an
 * optimistic flip.
 */
export async function fetchOpenReportState(
  targetType: ReportTargetType,
  targetId: string,
): Promise<OpenReportState> {
  const query = new URLSearchParams({ targetType, targetId });
  const res = await apiFetch(`/api/reports/state?${query.toString()}`);
  if (!res.ok) {
    throw new ReportApiError(
      res.status,
      parseApiError(res.status, await res.text())?.message ??
        NETWORK_ERROR_COPY,
    );
  }
  return openReportStateSchema.parse(await res.json());
}
