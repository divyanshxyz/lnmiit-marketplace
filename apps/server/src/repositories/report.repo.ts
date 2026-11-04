import { Prisma } from "../generated/prisma/client";
import { prisma } from "../lib/prisma";

// Report data access (SAFE-01, 06-01): thin Prisma wrappers in the favorite.repo.ts
// house style — no business logic, every write designed for idempotency, identity
// keyed on the session user's id (reporterId comes from req.user.id, never the body).
// The (reporter, target) dedupe backstop is the D-08 partial unique index
// reports_one_open_per_reporter_target (WHERE status = 'OPEN') in the 06-01 migration:
// createReport SWALLOWS exactly that P2002 (a repeated OR concurrent pile-on collapses
// into the winner's OPEN row — already-reported = success semantics) and rethrows
// everything else, so the errorHandler's P2002→409 mapping never fires for reports.
// hasOpenReport backs the server-reported "Reported" trigger state (06-04) — the
// re-arm (open: false) happens by construction when the row's status leaves OPEN.
// No visibility predicate here on purpose: the target is polymorphic (no FK on
// targetId), so reads key on the reporter's own triple, never a Listing join.

/**
 * Idempotent create (SAFE-01/D-08): a plain create whose P2002 — the partial unique
 * index catching a second OPEN report from the same reporter on the same target —
 * collapses to success semantics. Any other failure (including other Prisma errors)
 * rethrows untouched.
 */
export async function createReport(data: {
  reporterId: string;
  targetType: string;
  targetId: string;
  reason: string;
  detail: string | null;
}): Promise<void> {
  try {
    await prisma.report.create({ data });
  } catch (e) {
    if (!(
      e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002"
    )) {
      throw e;
    }
  }
}

/**
 * The caller's own open-report truth for one target (SAFE-01): true only while a row
 * with this exact (reporterId, targetType, targetId) triple sits in status OPEN —
 * the server-reported "Reported" state the client renders (never client-derived).
 */
export async function hasOpenReport(
  reporterId: string,
  targetType: string,
  targetId: string,
): Promise<boolean> {
  const open = await prisma.report.count({
    where: { reporterId, targetType, targetId, status: "OPEN" },
  });
  return open > 0;
}
