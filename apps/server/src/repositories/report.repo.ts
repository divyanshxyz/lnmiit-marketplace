import type { AdminQueueRow } from "@lnm/shared";
import { Prisma } from "../generated/prisma/client";
import { prisma } from "../lib/prisma";

// Report data access (SAFE-01, 06-01; admin queue projection 06-02): thin Prisma
// wrappers in the favorite.repo.ts house style — no business logic, every write
// designed for idempotency, identity keyed on the session user's id (reporterId comes
// from req.user.id, never the body). The (reporter, target) dedupe backstop is the
// D-08 partial unique index reports_one_open_per_reporter_target (WHERE status =
// 'OPEN') in the 06-01 migration: createReport SWALLOWS exactly that P2002 (a repeated
// OR concurrent pile-on collapses into the winner's OPEN row — already-reported =
// success semantics) and rethrows everything else, so the errorHandler's P2002→409
// mapping never fires for reports. hasOpenReport backs the server-reported "Reported"
// trigger state (06-04) — the re-arm (open: false) happens by construction when the
// row's status leaves OPEN.
// No visibility predicate here on purpose: the target is polymorphic (no FK on
// targetId), so reads key on the reporter's own triple, never a Listing join.
// 06-02 (SAFE-02) adds the ADMIN queue projection — the ONE sanctioned tombstone-
// discipline exception: its Listing join carries NO deletedAt predicate (the evidence
// view — a target tombstoned/seller-deleted after reporting still renders its
// evidence), while every member-surface read keeps its filters unchanged.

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

// --- Admin queue projection (SAFE-02, 06-02) --------------------------------------------

/** Server-side queue cap (RESEARCH Open Question 3 resolution): the newest 100 rows. */
const ADMIN_QUEUE_CAP = 100;

/**
 * One raw-SQL queue row. The polymorphic Report → target join cannot be expressed in
 * Prisma's typed API (no FK on targetId), so the listing.repo raw-SQL precedent governs:
 * every value is a tagged-template parameter (none here — the query is constant), the
 * generic asserts the row shape. Enum-string columns arrive as their stored strings;
 * the shared adminQueueRowSchema parse at the route boundary is the runtime assertion.
 */
interface AdminQueueSqlRow {
  id: string;
  targetType: string;
  targetId: string;
  reason: string;
  detail: string | null;
  status: string;
  createdAt: Date;
  resolvedAt: Date | null;
  reporterName: string | null;
  listingSlug: string | null;
  listingTitle: string | null;
  listingPrice: number | null;
  coverPublicId: string | null;
  live: boolean | null;
  listingSellerId: string | null;
  targetUserName: string | null;
  targetUserRole: string | null;
  resolutionAction: string | null;
  resolutionAdminName: string | null;
  resolutionCreatedAt: Date | null;
}

/**
 * The admin evidence view (SAFE-02/D-04, 06-02): the newest 100 reports (createdAt,
 * id DESC — the id tiebreak keeps the keyset stable), each row carrying
 * (a) the reporter's displayName byline (admins see who reported — this projection is
 * the ONLY surface it ever leaves the server for; the reported party never sees it),
 * (b) the target block — for LISTING targets the join is deliberately predicate-free
 * (NO `deletedAt IS NULL`): a target tombstoned or seller-deleted AFTER reporting
 * still renders its title/price/thumb evidence with `live = deletedAt IS NULL` so the
 * row degrades to "Listing no longer available" instead of breaking; for USER targets
 * the target User's displayName + role (the client suppresses Ban on admins);
 * (c) the D-04 resolution byline — the newest ModerationAction row for the target
 * (LATERAL top-1 by createdAt, id DESC) with the acting admin's displayName.
 * The shared adminQueueRowSchema parse happens at the route boundary — this repo maps
 * rows into the shape; the service passes them through untouched.
 */
export async function listReportsForAdmin(): Promise<AdminQueueRow[]> {
  const rows = await prisma.$queryRaw<AdminQueueSqlRow[]>`
    SELECT
      r."id",
      r."targetType",
      r."targetId",
      r."reason",
      r."detail",
      r."status",
      r."createdAt",
      r."resolvedAt",
      reporter."displayName" AS "reporterName",
      l."slug" AS "listingSlug",
      l."title" AS "listingTitle",
      l."price" AS "listingPrice",
      (SELECT li."publicId" FROM "ListingImage" li
        WHERE li."listingId" = l."id"
        ORDER BY li."sortOrder" ASC, li."id" ASC
        LIMIT 1) AS "coverPublicId",
      (l."deletedAt" IS NULL) AS "live",
      l."sellerId" AS "listingSellerId",
      tu."displayName" AS "targetUserName",
      tu."role" AS "targetUserRole",
      ma."action" AS "resolutionAction",
      ma."createdAt" AS "resolutionCreatedAt",
      admin."displayName" AS "resolutionAdminName"
    FROM "Report" r
    LEFT JOIN "User" reporter ON reporter."id" = r."reporterId"
    LEFT JOIN "Listing" l
      ON r."targetType" = 'LISTING' AND l."id" = r."targetId"
    LEFT JOIN "User" tu
      ON r."targetType" = 'USER' AND tu."id" = r."targetId"
    LEFT JOIN LATERAL (
      SELECT a."action", a."adminId", a."createdAt"
      FROM "ModerationAction" a
      WHERE a."targetType" = r."targetType" AND a."targetId" = r."targetId"
      ORDER BY a."createdAt" DESC, a."id" DESC
      LIMIT 1
    ) ma ON true
    LEFT JOIN "User" admin ON admin."id" = ma."adminId"
    ORDER BY r."createdAt" DESC, r."id" DESC
    LIMIT ${ADMIN_QUEUE_CAP}
  `;
  return rows.map((row) => ({
    id: row.id,
    targetType: row.targetType as AdminQueueRow["targetType"],
    targetId: row.targetId,
    reason: row.reason as AdminQueueRow["reason"],
    detail: row.detail,
    status: row.status as AdminQueueRow["status"],
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    reporterName: row.reporterName,
    listing:
      row.targetType === "LISTING" && row.listingSlug !== null
        ? {
            slug: row.listingSlug,
            title: row.listingTitle ?? "",
            price: row.listingPrice ?? 0,
            coverPublicId: row.coverPublicId,
            live: row.live ?? false,
            sellerId: row.listingSellerId ?? "",
          }
        : null,
    user:
      row.targetType === "USER" && row.targetUserRole !== null
        ? { displayName: row.targetUserName, role: row.targetUserRole }
        : null,
    resolution:
      row.resolutionAction === null || row.resolutionCreatedAt === null
        ? null
        : {
            action: row.resolutionAction as "TAKEDOWN" | "BAN" | "DISMISSED",
            adminName: row.resolutionAdminName,
            createdAt: row.resolutionCreatedAt.toISOString(),
          },
  }));
}

/**
 * Flip every OPEN report on one target to ACTIONED (SAFE-03, 06-02): the bounded
 * updateMany the takedown/ban transactions call INSIDE their interactive tx (the tx
 * parameter is required — this helper never runs standalone). Count is advisory (the
 * caller has no UX branch on "there were no open reports") — the flip rides the same
 * commit as the action itself, so the queue's resolved-byline is atomic with it.
 */
export function flipOpenReportsForTarget(
  tx: Prisma.TransactionClient,
  targetType: string,
  targetId: string,
) {
  return tx.report.updateMany({
    where: { targetType, targetId, status: "OPEN" },
    data: { status: "ACTIONED", resolvedAt: new Date() },
  });
}
