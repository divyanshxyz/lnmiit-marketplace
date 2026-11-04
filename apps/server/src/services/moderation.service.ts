import { AppError } from "../api/middleware/appError";
import { prisma } from "../lib/prisma";

// Moderation service (SAFE-02/SAFE-03, 06-02): the admin action engine over the
// 06-01 trust data plane. Controller-Service-Repository discipline — routes parse
// wire shapes, this file owns the action semantics, the repositories own the rows.
//
// THE HOUSE TRANSACTIONAL SHAPE (offer.service acceptOffer / 05-11 WR-04 precedent):
// every irreversible action is ONE bounded interactive transaction (the WHERE is the
// gate — a 0-row conditional update is the conflict/missing signal), and every
// network-y emission (mail enqueues, socket fan-out) happens strictly AFTER the
// commit and is best-effort (try/catch — a Redis/mail outage degrades to a log line
// and can never fail a committed action; the notifyOfflineSafe rule). The audit row
// (D-04) is created ONLY inside an action transaction — no code path anywhere
// updates or deletes ModerationAction rows (append-only by construction).
//
// 06-02 Task 1 ships dismissReport (SAFE-02 scope); Task 2 adds takedownListing and
// banUser (SAFE-03) beside it.

const REPORT_NOT_FOUND_MESSAGE = "Report not found.";
const REPORT_RESOLVED_MESSAGE = "Report already resolved.";

/**
 * Dismiss one report (SAFE-02): the admin closes an OPEN case without action. ONE
 * transaction — the conditional report.updateMany (WHERE id AND status OPEN) is the
 * gate (count 0 = already ACTIONED/DISMISSED → 409 CONFLICT), and its own
 * ModerationAction DISMISSED row lands in the SAME commit so the queue's resolved
 * byline attributes every disposition (D-04). The missing-report case 404s from the
 * advisory pre-read (same NOT_FOUND shape as deleteListing's count-0 gate).
 */
export async function dismissReport(
  adminId: string,
  reportId: string,
): Promise<void> {
  const report = await prisma.report.findUnique({
    where: { id: reportId },
    select: { targetType: true, targetId: true },
  });
  if (!report) {
    throw new AppError(404, "NOT_FOUND", REPORT_NOT_FOUND_MESSAGE);
  }
  await prisma.$transaction(async (tx) => {
    const dismissed = await tx.report.updateMany({
      where: { id: reportId, status: "OPEN" },
      data: { status: "DISMISSED", resolvedAt: new Date() },
    });
    if (dismissed.count === 0) {
      throw new AppError(409, "CONFLICT", REPORT_RESOLVED_MESSAGE);
    }
    await tx.moderationAction.create({
      data: {
        adminId,
        action: "DISMISSED",
        targetType: report.targetType,
        targetId: report.targetId,
        note: null, // a dismissal carries no note input (06-UI-SPEC: no confirmation)
      },
    });
  });
}
