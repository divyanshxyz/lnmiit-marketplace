import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../lib/prisma";
import { syncAdminRoles } from "./admin-sync.service";

// The D-01 boot-sync suite (06-03) on REAL Neon: the promote / demote / absent-email /
// idempotent-re-run semantics of the ONE levers-to-roles bridge. The env seam is mocked
// per the house seam-stub pattern — the REAL parsed .env object spreads first (so this
// file's prisma import keeps its live DATABASE_URL), and ADMIN_EMAILS becomes a getter
// over a hoisted holder that each case mutates to control the allowlist per test.
//
// Shared-branch note: the demote leg is intentionally GLOBAL (every ADMIN not in the
// allowlist returns to STUDENT — that IS the documented boot semantic). The server
// suite runs --no-file-parallelism, so sibling suites' ADMIN fixtures are already torn
// down when this file runs; any remaining ADMIN rows are dev data for which a demote
// on sync is exactly what a server restart does.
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
let promoteId: string;
let demoteId: string;

beforeAll(async () => {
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
});

afterAll(async () => {
  // Cleanup guard (01-REVIEW CRITICAL CR-01, copied verbatim): a failed beforeAll
  // leaves the ids unset — Prisma deleteMany ignores `undefined` filters, so an
  // unguarded cleanup here would wipe every User row on the shared Neon dev branch.
  const ids = [promoteId, demoteId].filter((id) => typeof id === "string");
  if (ids.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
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
});
