import { prisma } from "../../lib/prisma";
import { archiveExpired } from "../../repositories/listing.repo";

// WORK-02 expiry auto-archive sweep (04-03): the maintenance-worker processor over the
// 04-01 batch-flip seam (listing.repo.archiveExpired). The repo flip is the ONLY write —
// WHERE status = 'AVAILABLE' AND expiresAt < now AND deletedAt IS NULL — so RESERVED,
// SOLD, and ARCHIVED rows are NEVER sweep targets (the D-03 transition table has no sweep
// edge for them: zombie RESERVED is unreserveStale's job; SOLD/ARCHIVED are seller-owned
// states) and tombstoned rows are invisible. Sweeps never 409: count 0 is a silent no-op,
// never an error. Dry-run (the shipped SWEEP_DRY_RUN=true default) only COUNTS the
// affected rows and logs — nothing is written; enforcement flips via SWEEP_DRY_RUN="false"
// in .env + a process restart, never a code change.
export async function archiveExpiredSweep(
  now: Date,
  opts: { dryRun: boolean },
): Promise<void> {
  if (opts.dryRun) {
    const count = await prisma.listing.count({
      where: { status: "AVAILABLE", expiresAt: { lt: now }, deletedAt: null },
    });
    console.log(
      "[sweep:dry-run] archive-expired would archive",
      count,
      "listing(s)",
    );
    return;
  }
  const flipped = await archiveExpired(now);
  console.log("[sweep] archive-expired archived", flipped.count, "listing(s)");
}
