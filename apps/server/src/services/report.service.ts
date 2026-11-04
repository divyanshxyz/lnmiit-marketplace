import type { ReportInput } from "@lnm/shared";
import * as reportRepo from "../repositories/report.repo";
import { limitReport } from "../api/middleware/rateLimit";

// Report service (SAFE-01, 06-01): the abuse-control layer for member report
// submission. Domain/edge validation already happened at the route's
// validate(reportInputSchema, "body") — the service trusts the parsed input shape but
// OWNS the abuse controls: the rate limit and the DB dedupe backstop.
//
// Rate limits are invoked HERE, in the service, before the write (the otp.service
// call-site rule — rate limits never live in routes): limitReport burns the caller's
// rl:report window BEFORE any Report write, so an exhausted window can never flood the
// queue (T-06-01). The second net is the DB-level partial unique index swallowed as
// success inside report.repo.createReport (D-08's two-layer abuse net).

/**
 * Persist one structured report (SAFE-01/D-07/D-08): rate-limit first (the D-08
 * submission net), then the repo write whose P2002 swallow collapses duplicates into
 * the winner's OPEN row. Resolves without throwing for an already-open duplicate —
 * the ack is always 200 { ok: true }.
 */
export async function createReport(
  reporterId: string,
  input: ReportInput,
): Promise<void> {
  await limitReport(reporterId);
  await reportRepo.createReport({
    reporterId,
    targetType: input.targetType,
    targetId: input.targetId,
    reason: input.reason,
    detail: input.detail ?? null,
  });
}

/**
 * The caller's own open-report truth for one target (SAFE-01): the server-reported
 * "Reported" trigger state 06-04 renders and re-arms (open: false) when the report is
 * actioned/dismissed — never client-derived.
 */
export async function getOpenReportState(
  reporterId: string,
  targetType: string,
  targetId: string,
): Promise<{ open: boolean }> {
  return {
    open: await reportRepo.hasOpenReport(reporterId, targetType, targetId),
  };
}
