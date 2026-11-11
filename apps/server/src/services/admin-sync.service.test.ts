import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../lib/prisma";
import { syncAdminRoles } from "./admin-sync.service";

// The D-01 boot-sync suite (06-03) on REAL Neon: the promote / demote / absent-email /
// idempotent-re-run semantics of the ONE levers-to-roles bridge. The env seam is mocked
// per the house seam-stub pattern — the REAL parsed .env object spreads first (so this
// file's prisma import keeps its live DATABASE_URL), and ADMIN_EMAILS becomes a getter
// over a hoisted holder that each case mutates to control the allowlist per test.
//
// Shared-branch note (D-09 snapshot/restore, 15-03): the demote leg is intentionally
// GLOBAL (every ADMIN not in the allowlist returns to STUDENT — that IS the documented
// boot semantic), and this suite runs against the shared Neon dev branch that carries
// the owner's REAL admin row — which an earlier version of this suite stripped on every
// run (BR-06-2, observed mid-UAT 2026-11-06). The discipline now: beforeAll snapshots
// every real ADMIN id BEFORE any syncAdminRoles() call (the first demote leg of the
// suite must never touch an unrestored real row), and afterAll restores them (role
// ADMIN) AFTER the guarded fixture cleanup — fixture rows are deleted first, so no
// promoted fixture can resurrect as a phantom admin, and the restore's updateMany
// in-filter matches nothing on an empty snapshot (inherently guarded, unlike
// deleteMany). The server suite runs --no-file-parallelism, so sibling suites' ADMIN
// fixtures are already torn down when this file runs.
const envMock = vi.hoisted(() => ({ allowlist: [] as string[] }));
vi.mock("../config/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config/env")>();
  return {
    env: {
      ...actual.env,
      get ADMIN_EMAILS() {
        return envMock.allowlist;
      },
    },
  };
});

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const promoteEmail = `admin-sync-promote-${suffix}@lnmiit.ac.in`;
const demoteEmail = `admin-sync-demote-${suffix}@lnmiit.ac.in`;
const absentEmail = `admin-sync-absent-${suffix}@lnmiit.ac.in`;
// Branch-domain promote fixture (GATE-04, 15-03): the allowlist entry shape the
// widened D-08 refine makes legal — the boot-sync door must grant it identically.
const promote2Email = `admin-sync-promote2-${suffix}@cse.lnmiit.ac.in`;
let promoteId: string;
let demoteId: string;
let promote2Id: string;
let realAdminIds: string[] = [];

beforeAll(async () => {
  // D-09 snapshot: capture every REAL admin BEFORE any syncAdminRoles() call — this
  // must precede the suite's first demote leg (no sync has run yet in beforeAll).
  realAdminIds = (
    await prisma.user.findMany({
      where: { role: "ADMIN" },
      select: { id: true },
    })
  ).map((row) => row.id);
  const promote = await prisma.user.create({
    // Schema default role STUDENT — the pre-boot state of a signed-up non-admin.
    data: { email: promoteEmail },
    select: { id: true },
  });
  promoteId = promote.id;
  const demote = await prisma.user.create({
    data: { email: demoteEmail, role: "ADMIN" },
    select: { id: true },
  });
  demoteId = demote.id;
  const promote2 = await prisma.user.create({
    // Same pre-boot state, on a branch-domain address (GATE-04 boot-sync door).
    data: { email: promote2Email },
    select: { id: true },
  });
  promote2Id = promote2.id;
});

afterAll(async () => {
  // Cleanup guard (01-REVIEW CRITICAL CR-01, copied verbatim): a failed beforeAll
  // leaves the ids unset — Prisma deleteMany ignores `undefined` filters, so an
  // unguarded cleanup here would wipe every User row on the shared Neon dev branch.
  const ids = [promoteId, demoteId, promote2Id].filter(
    (id) => typeof id === "string",
  );
  if (ids.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }
  // D-09 restore: runs AFTER fixture deletion (no phantom-admin resurrection — only
  // ids captured in beforeAll are re-promoted), and the in-filter is inherently safe
  // on an empty snapshot.
  if (realAdminIds.length > 0) {
    await prisma.user.updateMany({
      where: { id: { in: realAdminIds } },
      data: { role: "ADMIN" },
    });
  }
  await prisma.$disconnect();
});

describe("syncAdminRoles (D-01 boot sync)", () => {
  it("promotes an allowlisted STUDENT fixture to ADMIN", async () => {
    envMock.allowlist = [promoteEmail];
    await syncAdminRoles();
    const row = await prisma.user.findUnique({
      where: { id: promoteId! },
      select: { role: true },
    });
    expect(row?.role).toBe("ADMIN");
  });

  it("demotes an ADMIN fixture whose email is not in the allowlist to STUDENT", async () => {
    envMock.allowlist = [promoteEmail]; // demoteEmail deliberately absent
    await syncAdminRoles();
    const demoted = await prisma.user.findUnique({
      where: { id: demoteId! },
      select: { role: true },
    });
    expect(demoted?.role).toBe("STUDENT");
    // The same run never touches the allowlisted admin — no cross-effect.
    const keep = await prisma.user.findUnique({
      where: { id: promoteId! },
      select: { role: true },
    });
    expect(keep?.role).toBe("ADMIN");
  });

  it("an allowlist email with NO User row is a no-op — no error, no row", async () => {
    envMock.allowlist = [absentEmail];
    // The signed-up-later admin is simply absent (Pitfall 8) — the sync resolves
    // without creating anything; the verifyOtp role stamp promotes them at OTP time.
    await expect(syncAdminRoles()).resolves.toBeUndefined();
    expect(await prisma.user.count({ where: { email: absentEmail } })).toBe(0);
  });

  it("idempotent re-run: an already-ADMIN allowlisted user stays ADMIN", async () => {
    envMock.allowlist = [promoteEmail];
    await syncAdminRoles();
    await syncAdminRoles();
    const row = await prisma.user.findUnique({
      where: { id: promoteId! },
      select: { role: true },
    });
    expect(row?.role).toBe("ADMIN");
  });

  it("a root-domain allowlist entry does NOT promote the branch-domain fixture — exact-match in-leg, no suffix widening (GATE-04)", async () => {
    // The negative arm of the exact-match pin: the branch fixture's OWN local part
    // allowlisted on the ROOT domain must not grant it — a domain-suffix drift in
    // the in-leg (an endsWith-style widening) would, and no existing case would
    // notice. The twin has no User row (the absent-email no-op), so the promote leg
    // matches nothing and the branch fixture stays STUDENT.
    const rootTwinEmail = `admin-sync-promote2-${suffix}@lnmiit.ac.in`;
    envMock.allowlist = [rootTwinEmail];
    await syncAdminRoles();
    const row = await prisma.user.findUnique({
      where: { id: promote2Id! },
      select: { role: true },
    });
    expect(row?.role).toBe("STUDENT");
  });

  it("promotes an allowlisted BRANCH-DOMAIN STUDENT fixture to ADMIN (the GATE-04 boot-sync door)", async () => {
    // Exact-match `in` leg over the lowercased allowlist — the branch-domain entry
    // (legal since the D-08 refine) matches only itself; no normalization anywhere.
    envMock.allowlist = [promote2Email];
    await syncAdminRoles();
    const row = await prisma.user.findUnique({
      where: { id: promote2Id! },
      select: { role: true },
    });
    expect(row?.role).toBe("ADMIN");
  });
});

// D-08 (15-03): demote-leg observability — a sweep that strips >0 ADMIN rows logs
// the count with the [boot] marker (the house console shape from index.ts), so a
// misconfigured rotation (or the empty-allowlist strip-all) is visible in boot
// output. Observability ONLY: the exact-match notIn semantics are byte-unchanged
// (GATE-04) — the log rides the captured updateMany result.
describe("syncAdminRoles demote-count observability (D-08)", () => {
  /** Finds the demote-count boot line among captured console.log calls. */
  const demoteLine = (calls: unknown[][]): unknown[] | undefined =>
    calls.find((call) =>
      call.some(
        (arg) =>
          typeof arg === "string" && arg.includes("[boot] admin sync: demoted"),
      ),
    );

  it("logs the demoted count with the [boot] marker when the sweep strips rows", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      // Guarantee the demote leg strips >= 1 row deterministically: the demote
      // fixture (stripped to STUDENT by the earlier cases) is re-promoted first,
      // then left out of the allowlist — exactly one row for the sweep to strip.
      await prisma.user.update({
        where: { id: demoteId! },
        data: { role: "ADMIN" },
      });
      envMock.allowlist = [promoteEmail]; // demoteEmail deliberately absent
      await syncAdminRoles();
      const line = demoteLine(logSpy.mock.calls);
      expect(line).toBeDefined();
      expect(
        line?.some(
          (arg) =>
            typeof arg === "string" &&
            /\[boot\] admin sync: demoted [1-9]\d* ADMIN row/.test(arg),
        ),
      ).toBe(true);
    } finally {
      logSpy.mockRestore();
    }
  });

  it("logs nothing when the demote sweep strips zero rows", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      // Allowlist every current ADMIN email — the notIn leg matches nothing.
      envMock.allowlist = (
        await prisma.user.findMany({
          where: { role: "ADMIN" },
          select: { email: true },
        })
      ).map((row) => row.email);
      await syncAdminRoles();
      expect(demoteLine(logSpy.mock.calls)).toBeUndefined();
    } finally {
      logSpy.mockRestore();
    }
  });
});
