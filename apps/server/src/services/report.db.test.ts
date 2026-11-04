import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../lib/prisma";
import { createReport, hasOpenReport } from "../repositories/report.repo";

// The report DB suite (SAFE-01/D-08, 06-01) — the executable proof of the dedupe
// backstop against the REAL Neon dev branch, pinned where it lives (the repo + the
// partial unique index, not the route). Idioms copied from favorites.db.test.ts:
// a unique suffix per run, a GUARDED afterAll cleanup (01-REVIEW CRITICAL CR-01 — a
// failed beforeAll must never wipe the shared dev branch), and real-write assertions.
// The partial index reports_one_open_per_reporter_target (WHERE status = 'OPEN') is
// the serialization point: createReport swallows exactly that P2002, so the suite also
// probes the RAW duplicate insert to prove the DB constraint — not a silent app-level
// no-op — is what fired.
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const reporterEmail = `reports-db-reporter-${suffix}@lnmiit.ac.in`;
const otherEmail = `reports-db-other-${suffix}@lnmiit.ac.in`;
let reporterId: string;
let otherId: string;

// Polymorphic targets are free strings (no FK) — unique per run for the same reason
// as the route suite.
const dedupeTarget = `reports-db-dedupe-listing-${suffix}`;
const independentListingTarget = `reports-db-indep-listing-${suffix}`;
const independentUserTarget = `reports-db-indep-user-${suffix}`;

/** Live OPEN rows one reporter holds for one (targetType, targetId) pair. */
function countOpen(
  whoId: string,
  targetType: string,
  targetId: string,
): Promise<number> {
  return prisma.report.count({
    where: { reporterId: whoId, targetType, targetId, status: "OPEN" },
  });
}

beforeAll(async () => {
  const reporter = await prisma.user.create({
    data: { email: reporterEmail },
    select: { id: true },
  });
  reporterId = reporter.id;
  const other = await prisma.user.create({
    data: { email: otherEmail },
    select: { id: true },
  });
  otherId = other.id;
});

afterAll(async () => {
  // Reporter-guarded child-first cleanup: Report rows go first (Report → User FK is
  // RESTRICT), then the fixture users.
  const ids = [reporterId, otherId].filter((id) => typeof id === "string");
  if (ids.length > 0) {
    await prisma.report.deleteMany({ where: { reporterId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }
  await prisma.$disconnect();
});

describe("D-08 — one OPEN report per (reporter, target) on real Neon", () => {
  it("createReport persists an OPEN row with the structured reason", async () => {
    await createReport({
      reporterId: reporterId!,
      targetType: "LISTING",
      targetId: dedupeTarget,
      reason: "SCAM_FRAUD",
      detail: "off-app payment request",
    });
    expect(await countOpen(reporterId!, "LISTING", dedupeTarget)).toBe(1);
    const row = await prisma.report.findFirst({
      where: {
        reporterId: reporterId!,
        targetType: "LISTING",
        targetId: dedupeTarget,
      },
    });
    expect(row?.status).toBe("OPEN");
    expect(row?.reason).toBe("SCAM_FRAUD");
    expect(row?.detail).toBe("off-app payment request");
    expect(row?.resolvedAt).toBeNull();
  });

  it("a second createReport with the same triple resolves without throwing and the OPEN count stays exactly 1 (the partial index fired)", async () => {
    // The idempotent double-report: P2002 is already-open = success semantics — no throw.
    await createReport({
      reporterId: reporterId!,
      targetType: "LISTING",
      targetId: dedupeTarget,
      reason: "SCAM_FRAUD",
      detail: null,
    });
    expect(await countOpen(reporterId!, "LISTING", dedupeTarget)).toBe(1);

    // The backstop itself: a RAW duplicate insert rejects P2002 — the DB constraint
    // the repo's swallow rides (foundation.db.test.ts idiom), not an app no-op.
    await expect(
      prisma.report.create({
        data: {
          reporterId: reporterId!,
          targetType: "LISTING",
          targetId: dedupeTarget,
          reason: "SCAM_FRAUD",
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("re-reporting succeeds after the case leaves OPEN — the WHERE status = 'OPEN' predicate, not a plain unique", async () => {
    // Direct status flip — the action flow is 06-02's; the suite only needs the row
    // OUT of OPEN to prove the partial predicate re-arms.
    const dismissed = await prisma.report.updateMany({
      where: {
        reporterId: reporterId!,
        targetType: "LISTING",
        targetId: dedupeTarget,
      },
      data: { status: "DISMISSED", resolvedAt: new Date() },
    });
    expect(dismissed.count).toBe(1);

    await createReport({
      reporterId: reporterId!,
      targetType: "LISTING",
      targetId: dedupeTarget,
      reason: "SPAM",
      detail: null,
    });
    // A NEW OPEN row exists alongside the DISMISSED one — a plain unique would have
    // blocked the second row outright.
    expect(await countOpen(reporterId!, "LISTING", dedupeTarget)).toBe(1);
    const total = await prisma.report.count({
      where: {
        reporterId: reporterId!,
        targetType: "LISTING",
        targetId: dedupeTarget,
      },
    });
    expect(total).toBe(2);
  });
});

describe("D-08 — per-target independence and cross-reporter isolation", () => {
  it("the same reporter CAN hold one OPEN LISTING report and one OPEN USER report simultaneously", async () => {
    await createReport({
      reporterId: reporterId!,
      targetType: "LISTING",
      targetId: independentListingTarget,
      reason: "PROHIBITED_ITEM",
      detail: null,
    });
    await createReport({
      reporterId: reporterId!,
      targetType: "USER",
      targetId: independentUserTarget,
      reason: "HARASSMENT",
      detail: null,
    });
    // Different targetType (or targetId) = different target — the per-target
    // independence the UI-SPEC Reported state requires.
    expect(
      await countOpen(reporterId!, "LISTING", independentListingTarget),
    ).toBe(1);
    expect(await countOpen(reporterId!, "USER", independentUserTarget)).toBe(1);
  });

  it("hasOpenReport is true only for the reporter's own triple — a second user's read on the same target is false", async () => {
    expect(
      await hasOpenReport(reporterId!, "LISTING", independentListingTarget),
    ).toBe(true);
    expect(
      await hasOpenReport(otherId!, "LISTING", independentListingTarget),
    ).toBe(false);
    expect(await hasOpenReport(otherId!, "USER", independentUserTarget)).toBe(
      false,
    );
  });
});
