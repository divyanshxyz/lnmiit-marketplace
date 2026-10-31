import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { prisma } from "../lib/prisma";

import {
  MAINTENANCE_WORKER_OPTIONS,
  processMaintenanceJob,
} from "./maintenance.worker";
import { archiveExpiredSweep } from "./sweeps/archiveExpired";
import type { CloudinaryAdminApi } from "./sweeps/purgeOrphans";
import { ORPHAN_GRACE_HOURS, runPurgeOrphans } from "./sweeps/purgeOrphans";
import {
  RESERVED_STALE_DAYS,
  unreserveStaleSweep,
} from "./sweeps/unreserveStale";

// 04-03 Task 3 suite (WORK-02/03/04 proofs):
// - Purge unit cases run against a RECORDING Admin API double — real Cloudinary is never
//   contacted, and this file never constructs a real Worker or exercises the real Upstash
//   queue path (mail.worker.test.ts owns that exclusivity; importing the worker module
//   only constructs the shared config/redis singleton, exactly like mail.worker.test.ts).
// - DB-sweep cases run against real Neon with suffix fixtures + a guarded afterAll
//   (foundation.db.test.ts idiom) and a SYNTHETIC sweep clock (see SWEEP_NOW below).

const DAY_MS = 86_400_000;

/**
 * Synthetic sweep clock: 04-01's policy-free sweep seams take `now` as a parameter, and a
 * clock fixed in the PAST — before every real row's backfilled expiresAt (createdAt+30d,
 * all created 2026-10/11) and before any real statusChangedAt (NULL or 2026-10+) — bounds
 * the GLOBAL batch flips to THIS file's fixtures on the shared Neon dev branch. The
 * exact-count assertions below double as canaries: any unexpected row matching a sweep's
 * WHERE predicate fails these tests loudly instead of silently sweeping shared data.
 */
const SWEEP_NOW = new Date("2026-06-01T03:00:00.000Z");

/** Admin API created_at string, hours before the synthetic clock. */
function hoursBeforeSweep(hours: number): string {
  return new Date(SWEEP_NOW.getTime() - hours * 3_600_000).toISOString();
}

interface FakeResource {
  public_id: string;
  created_at: string;
}

type PurgeListOptions = Parameters<CloudinaryAdminApi["resources"]>[0];

/**
 * Recording Admin API double (mail.worker.test.ts's recordingMailer idiom): collects the
 * resources() options and every delete_resources() chunk. `failChunk` receives the 0-based
 * chunk index and makes that delete throw (the HTTP 420 best-effort case).
 */
function recordingApi(
  pages: FakeResource[][],
  failChunk?: (chunkIndex: number) => boolean,
): {
  api: CloudinaryAdminApi;
  resourceOptions: PurgeListOptions[];
  deleteChunks: string[][];
} {
  const resourceOptions: PurgeListOptions[] = [];
  const deleteChunks: string[][] = [];
  let pageIndex = 0;
  const api: CloudinaryAdminApi = {
    async resources(options) {
      resourceOptions.push(options);
      const page = pages[pageIndex] ?? [];
      pageIndex += 1;
      return {
        resources: page,
        next_cursor:
          pageIndex < pages.length ? `cursor-${pageIndex}` : undefined,
      };
    },
    async delete_resources(ids) {
      const chunkIndex = deleteChunks.length;
      deleteChunks.push(ids);
      if (failChunk?.(chunkIndex)) {
        throw new Error("HTTP 420: rate limited");
      }
      return {};
    },
  };
  return { api, resourceOptions, deleteChunks };
}

// --- Real-Neon fixtures (suffix-scoped, guarded cleanup) --------------------------------

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const email = `maintenance-test-${suffix}@lnmiit.ac.in`;
let sellerId: string;
let expiredAvailableId: string;
let freshAvailableId: string;
let expiredReservedId: string;
let staleReservedId: string;
let freshReservedId: string;
const REFERENCED_PUBLIC_ID = `listings/maint-ref-${suffix}`;

function createFixtureListing(
  seller: string,
  data: {
    slug: string;
    status?: "AVAILABLE" | "RESERVED";
    expiresAt?: Date;
    statusChangedAt?: Date;
  },
): Promise<{ id: string }> {
  return prisma.listing.create({
    data: {
      sellerId: seller,
      slug: data.slug,
      title: "Maintenance sweep fixture",
      description: "Created by maintenance.worker.test.ts",
      price: 100000, // integer paise
      condition: "GOOD",
      hostel: "BH1",
      category: "MISC",
      ...(data.status ? { status: data.status } : {}),
      ...(data.expiresAt ? { expiresAt: data.expiresAt } : {}),
      ...(data.statusChangedAt
        ? { statusChangedAt: data.statusChangedAt }
        : {}),
    },
    select: { id: true },
  });
}

beforeAll(async () => {
  const user = await prisma.user.create({
    data: { email },
    select: { id: true },
  });
  sellerId = user.id;
  expiredAvailableId = (
    await createFixtureListing(sellerId, {
      slug: `maint-expired-avail-${suffix}`,
      expiresAt: new Date(SWEEP_NOW.getTime() - DAY_MS),
    })
  ).id;
  freshAvailableId = (
    await createFixtureListing(sellerId, {
      slug: `maint-fresh-avail-${suffix}`,
      expiresAt: new Date(SWEEP_NOW.getTime() + 30 * DAY_MS),
    })
  ).id;
  expiredReservedId = (
    await createFixtureListing(sellerId, {
      slug: `maint-expired-reserved-${suffix}`,
      status: "RESERVED",
      expiresAt: new Date(SWEEP_NOW.getTime() - DAY_MS),
      statusChangedAt: new Date(SWEEP_NOW.getTime() - DAY_MS),
    })
  ).id;
  staleReservedId = (
    await createFixtureListing(sellerId, {
      slug: `maint-stale-reserved-${suffix}`,
      status: "RESERVED",
      statusChangedAt: new Date(
        SWEEP_NOW.getTime() - (RESERVED_STALE_DAYS + 1) * DAY_MS,
      ),
    })
  ).id;
  freshReservedId = (
    await createFixtureListing(sellerId, {
      slug: `maint-fresh-reserved-${suffix}`,
      status: "RESERVED",
      statusChangedAt: new Date(
        SWEEP_NOW.getTime() - (RESERVED_STALE_DAYS - 1) * DAY_MS,
      ),
    })
  ).id;
  // The referenced-asset fixture (WORK-03): one ListingImage row whose publicId the purge
  // double also reports as a live Cloudinary asset — the DB cross-check must exclude it.
  const referencedListing = await createFixtureListing(sellerId, {
    slug: `maint-ref-image-${suffix}`,
  });
  await prisma.listingImage.create({
    data: {
      listingId: referencedListing.id,
      publicId: REFERENCED_PUBLIC_ID,
      sortOrder: 0,
    },
  });
});

afterAll(async () => {
  // Cleanup guard (01-REVIEW CRITICAL CR-01): a failed beforeAll leaves sellerId unset —
  // an unguarded cleanup would wipe every User+Listing row on the shared Neon dev branch.
  if (!sellerId) return;
  await prisma.listing.deleteMany({ where: { sellerId } }); // ListingImage rows cascade
  await prisma.user.deleteMany({ where: { id: sellerId } });
  await prisma.$disconnect();
});

// --- WORK-02: archive-expired sweep ------------------------------------------------------

describe("archive-expired sweep (WORK-02, real Neon)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("dry-run leaves an expired AVAILABLE row untouched and logs the affected count", async () => {
    const logSpy = vi.spyOn(console, "log");
    await archiveExpiredSweep(SWEEP_NOW, { dryRun: true });
    expect(logSpy).toHaveBeenCalledWith(
      "[sweep:dry-run] archive-expired would archive",
      1,
      "listing(s)",
    );
    const row = await prisma.listing.findUnique({
      where: { id: expiredAvailableId },
    });
    expect(row?.status).toBe("AVAILABLE");
    expect(row?.statusChangedAt).toBeNull();
  });

  it("enforcement flips ONLY the expired AVAILABLE row — RESERVED and fresh rows untouched (sweep authority)", async () => {
    await archiveExpiredSweep(SWEEP_NOW, { dryRun: false });
    const archived = await prisma.listing.findUnique({
      where: { id: expiredAvailableId },
    });
    expect(archived?.status).toBe("ARCHIVED");
    expect(archived?.statusChangedAt?.getTime()).toBe(SWEEP_NOW.getTime());
    const fresh = await prisma.listing.findUnique({
      where: { id: freshAvailableId },
    });
    expect(fresh?.status).toBe("AVAILABLE");
    const expiredReserved = await prisma.listing.findUnique({
      where: { id: expiredReservedId },
    });
    // An expired RESERVED row is NEVER an archive target — the D-03 table has no
    // AVAILABLE→ARCHIVED sweep edge and RESERVED is unreserveStale's job.
    expect(expiredReserved?.status).toBe("RESERVED");
  });
});

// --- D-02: unreserve-stale sweep ----------------------------------------------------------

describe("unreserve-stale sweep (D-02, real Neon)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("resolves D-02's ~7-day window to exactly RESERVED_STALE_DAYS = 7", () => {
    expect(RESERVED_STALE_DAYS).toBe(7);
  });

  it("dry-run counts and logs without writing", async () => {
    const logSpy = vi.spyOn(console, "log");
    await unreserveStaleSweep(SWEEP_NOW, { dryRun: true });
    expect(logSpy).toHaveBeenCalledWith(
      "[sweep:dry-run] unreserve-stale would unreserve",
      1,
      "listing(s)",
    );
    const row = await prisma.listing.findUnique({
      where: { id: staleReservedId },
    });
    expect(row?.status).toBe("RESERVED");
  });

  it("enforcement flips ONLY the stale RESERVED row — the clock is statusChangedAt, never updatedAt", async () => {
    await unreserveStaleSweep(SWEEP_NOW, { dryRun: false });
    const unreserved = await prisma.listing.findUnique({
      where: { id: staleReservedId },
    });
    expect(unreserved?.status).toBe("AVAILABLE");
    expect(unreserved?.statusChangedAt?.getTime()).toBe(SWEEP_NOW.getTime());
    const fresh = await prisma.listing.findUnique({
      where: { id: freshReservedId },
    });
    expect(fresh?.status).toBe("RESERVED"); // recent flip — inside the 7-day window
    const expired = await prisma.listing.findUnique({
      where: { id: expiredReservedId },
    });
    expect(expired?.status).toBe("RESERVED"); // flipped 1d ago — also inside the window
  });
});

// --- WORK-03: purge-orphans (recording double, never real Cloudinary) ---------------------

describe("purge-orphans (WORK-03, recording api double)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("carries the 48h grace (above the roadmap's ≥24h floor)", () => {
    expect(ORPHAN_GRACE_HOURS).toBe(48);
  });

  it("lists via api.resources({ prefix: 'listings/', max_results: 500 }) with next_cursor pagination", async () => {
    const { api, resourceOptions, deleteChunks } = recordingApi([
      [
        { public_id: "listings/page1-a", created_at: hoursBeforeSweep(60) },
        { public_id: "listings/page1-b", created_at: hoursBeforeSweep(60) },
      ],
      [{ public_id: "listings/page2-a", created_at: hoursBeforeSweep(60) }],
    ]);
    await runPurgeOrphans(SWEEP_NOW, { dryRun: false, api });
    expect(resourceOptions).toHaveLength(2);
    expect(resourceOptions[0]).toMatchObject({
      prefix: "listings/",
      max_results: 500,
    });
    expect(resourceOptions[0]?.next_cursor).toBeUndefined(); // first page: no cursor in
    expect(resourceOptions[1]?.next_cursor).toBe("cursor-1"); // first page's cursor fed forward
    // All three pages' assets collected and deleted exactly once, by explicit id.
    expect(deleteChunks).toEqual([
      ["listings/page1-a", "listings/page1-b", "listings/page2-a"],
    ]);
  });

  it("NEVER candidates a publicId the DB references — tombstones stay referenced (no deletedAt filter)", async () => {
    const orphanOld = `listings/orphan-old-${suffix}`;
    const { api, deleteChunks } = recordingApi([
      [
        // Referenced: a ListingImage row with this exact publicId exists (beforeAll seed).
        { public_id: REFERENCED_PUBLIC_ID, created_at: hoursBeforeSweep(60) },
        { public_id: orphanOld, created_at: hoursBeforeSweep(60) },
      ],
    ]);
    await runPurgeOrphans(SWEEP_NOW, { dryRun: false, api });
    expect(deleteChunks).toEqual([[orphanOld]]);
    for (const chunk of deleteChunks) {
      expect(chunk).not.toContain(REFERENCED_PUBLIC_ID);
    }
  });

  it("skips unreferenced assets inside the 48h grace and deletes those past it", async () => {
    const orphanYoung = `listings/orphan-young-${suffix}`; // 10h old — inside the grace
    const orphanPast = `listings/orphan-past-${suffix}`; // 72h old — past the grace
    const { api, deleteChunks } = recordingApi([
      [
        { public_id: orphanYoung, created_at: hoursBeforeSweep(10) },
        { public_id: orphanPast, created_at: hoursBeforeSweep(72) },
      ],
    ]);
    await runPurgeOrphans(SWEEP_NOW, { dryRun: false, api });
    expect(deleteChunks).toEqual([[orphanPast]]);
  });

  it("dry-run produces zero delete calls and logs the candidates", async () => {
    const orphanOld = `listings/dry-run-old-${suffix}`;
    const { api, deleteChunks } = recordingApi([
      [{ public_id: orphanOld, created_at: hoursBeforeSweep(60) }],
    ]);
    const logSpy = vi.spyOn(console, "log");
    await runPurgeOrphans(SWEEP_NOW, { dryRun: true, api });
    expect(deleteChunks).toEqual([]);
    expect(logSpy).toHaveBeenCalledWith(
      "[sweep:dry-run] purge-orphans candidates:",
      [orphanOld],
    );
  });

  it("deletes in batches of ≤100 explicit public_ids (250 orphans → 100 + 100 + 50)", async () => {
    const assets: FakeResource[] = Array.from({ length: 250 }, (_, i) => ({
      public_id: `listings/batch-${suffix}-${i}`,
      created_at: hoursBeforeSweep(60),
    }));
    const { api, deleteChunks } = recordingApi([assets]);
    await runPurgeOrphans(SWEEP_NOW, { dryRun: false, api });
    expect(deleteChunks).toHaveLength(3);
    expect(deleteChunks.map((chunk) => chunk.length)).toEqual([100, 100, 50]);
    expect(deleteChunks.flat()).toHaveLength(250); // every candidate deleted exactly once
  });

  it("a throwing batch never prevents later batches (best-effort per chunk, HTTP 420 included)", async () => {
    const assets: FakeResource[] = Array.from({ length: 150 }, (_, i) => ({
      public_id: `listings/best-effort-${suffix}-${i}`,
      created_at: hoursBeforeSweep(60),
    }));
    const { api, deleteChunks } = recordingApi(
      [assets],
      (index) => index === 0,
    );
    // Must NOT reject: the failed first chunk is caught, logged, and the sweep continues.
    await expect(
      runPurgeOrphans(SWEEP_NOW, { dryRun: false, api }),
    ).resolves.toBeUndefined();
    expect(deleteChunks).toHaveLength(2); // failed chunk 0 AND the subsequent chunk 1
    expect(deleteChunks[1]).toHaveLength(50);
  });
});

// --- Dispatch + WORK-04 -------------------------------------------------------------------

describe("processMaintenanceJob dispatch (parse-on-entry)", () => {
  it("fails a job with an unknown name loudly instead of silently no-oping", async () => {
    await expect(
      processMaintenanceJob({ name: "not-a-real-sweep" }),
    ).rejects.toThrow();
  });
});

describe("WORK-04 worker options (mechanical budget proof)", () => {
  it("carries the mail-worker tuning verbatim — defaults would idle at ~430K commands/month", () => {
    expect(MAINTENANCE_WORKER_OPTIONS).toMatchObject({
      concurrency: 1,
      drainDelay: 60,
      stalledInterval: 300000,
    });
  });
});
