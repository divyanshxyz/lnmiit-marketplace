import { prisma } from "../../lib/prisma";
import { unreserveStale } from "../../repositories/listing.repo";

// D-02's "~7 days" auto-unreserve window, resolved to exactly 7 (04-03 Task 2). The 04-01
// seam stays policy-free (it takes the cutoff as a parameter) — the scheduler owns the N.
export const RESERVED_STALE_DAYS = 7;

// D-02 auto-unreserve sweep (04-03): flips ONLY rows with status = 'RESERVED' AND
// statusChangedAt < now − RESERVED_STALE_DAYS back to AVAILABLE, through the 04-01 batch
// seam (listing.repo.unreserveStale). The clock is statusChangedAt — NEVER updatedAt,
// which D-04 edits pollute (the whole reason the column exists). The WHERE predicate is
// the atomic backstop: a sweep racing a seller transition serializes on the Postgres row
// lock and the loser matches 0 rows — sweep losers no-op silently, never 409 (D-01).
// Dry-run (the shipped SWEEP_DRY_RUN=true default) only COUNTS and logs — nothing is
// written; enforcement flips via SWEEP_DRY_RUN="false" + a process restart.
export async function unreserveStaleSweep(
  now: Date,
  opts: { dryRun: boolean },
): Promise<void> {
  const cutoff = new Date(now.getTime() - RESERVED_STALE_DAYS * 86_400_000);
  if (opts.dryRun) {
    const count = await prisma.listing.count({
      where: {
        status: "RESERVED",
        statusChangedAt: { lt: cutoff },
        deletedAt: null,
      },
    });
    console.log(
      "[sweep:dry-run] unreserve-stale would unreserve",
      count,
      "listing(s)",
    );
    return;
  }
  const flipped = await unreserveStale(now, cutoff);
  console.log(
    "[sweep] unreserve-stale unreserved",
    flipped.count,
    "listing(s)",
  );
}
