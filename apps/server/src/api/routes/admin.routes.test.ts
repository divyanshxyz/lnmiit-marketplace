import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { adminQueueRowSchema, errorResponseSchema } from "@lnm/shared";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import type { OtpJob } from "../../workers/mail.types";
import { mailQueue } from "../../workers/queues";

// Route-level SAFE-02 tests (06-02) over real HTTP (supertest) with real OTP sessions
// — the reports.routes.test.ts idiom. The isolation seams (02-03 contract): the
// producer seam (the real shared "mail" queue belongs to the worker suite; the
// moderation enqueues here are recorded by the mock) and the rateLimit seam (route
// tests share one loopback identity). The factory carries EVERY limiter the
// transitive createApp() imports touch — a missing named export fails the mock at
// load. Roles are set DIRECTLY on the fixture rows (boot sync is 06-03's job — this
// suite only needs requireAdmin's fresh-row check to see ADMIN vs STUDENT).
vi.mock("../../workers/queues", () => ({
  mailQueue: { add: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("../../api/middleware/rateLimit", () => ({
  limitOtpSend: vi.fn().mockResolvedValue(undefined),
  limitOtpVerify: vi.fn().mockResolvedValue(undefined),
  limitListingCreate: vi.fn().mockResolvedValue(undefined),
  limitUploadSign: vi.fn().mockResolvedValue(undefined),
  limitRelist: vi.fn().mockResolvedValue(undefined),
  limitChatMessage: vi.fn().mockResolvedValue(undefined),
  limitOffer: vi.fn().mockResolvedValue(undefined),
  limitReport: vi.fn().mockResolvedValue(undefined),
}));

const app = createApp();

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const adminEmail = `admin-route-admin-${suffix}@lnmiit.ac.in`;
const studentEmail = `admin-route-student-${suffix}@lnmiit.ac.in`;
const otherAdminEmail = `admin-route-other-admin-${suffix}@lnmiit.ac.in`;
// Branch-domain admin fixture (GATE-04, 15-03): the address shape the widened D-08
// refine makes legal — requireAdmin must admit it on the role check alone.
const branchAdminEmail = `admin-route-branch-admin-${suffix}@cse.lnmiit.ac.in`;
const usedEmails = [
  adminEmail,
  studentEmail,
  otherAdminEmail,
  branchAdminEmail,
];
let adminId: string;
let studentId: string;
let otherAdminId: string;
let branchAdminId: string;
let adminCookie: string;
let studentCookie: string;
let branchAdminCookie: string;

let listingAId: string;
let listingASlug: string;
let listingBId: string;
let listingBSlug: string;
let reportAId: string;
let reportBId: string;
let userReportId: string;

/** Sign the email in via the real OTP flow and return the cookie header line (chats idiom). */
async function signIn(asEmail: string): Promise<string> {
  await request(app).post("/api/auth/request-otp").send({ email: asEmail });
  const code = vi
    .mocked(mailQueue.add)
    .mock.calls.findLast(
      (call): call is [string, OtpJob] =>
        call[1].to === asEmail && call[1].kind === "otp",
    )?.[1].code;
  if (!code) throw new Error(`no enqueued OTP for ${asEmail}`);
  const res = await request(app)
    .post("/api/auth/verify-otp")
    .send({ email: asEmail, code });
  expect(res.status).toBe(200);
  const cookies = res.headers["set-cookie"];
  return Array.isArray(cookies)
    ? cookies.map((c) => c.split(";")[0]).join("; ")
    : cookies;
}

beforeAll(async () => {
  const [admin, student, otherAdmin, branchAdmin] = await Promise.all(
    [
      { email: adminEmail, role: "ADMIN" as const, displayName: "Admin Ada" },
      {
        email: studentEmail,
        role: "STUDENT" as const,
        displayName: "Student Sam",
      },
      {
        email: otherAdminEmail,
        role: "ADMIN" as const,
        displayName: "Admin Bea",
      },
      {
        email: branchAdminEmail,
        role: "ADMIN" as const,
        displayName: "Admin Cee",
      },
    ].map(({ email, role, displayName }) =>
      prisma.user.create({
        data: { email, role, displayName },
        select: { id: true },
      }),
    ),
  );
  adminId = admin.id;
  studentId = student.id;
  otherAdminId = otherAdmin.id;
  branchAdminId = branchAdmin.id;

  // Listing A: still live when the queue is read — the takedown test flips it later.
  const listingA = await prisma.listing.create({
    data: {
      sellerId: studentId,
      slug: `admin-route-a-${suffix}`,
      title: "Admin route listing A",
      description: "Created by admin.routes.test.ts (A)",
      category: "MISC",
      price: 100_000,
      condition: "GOOD",
      hostel: "BH1",
    },
    select: { id: true, slug: true },
  });
  listingAId = listingA.id;
  listingASlug = listingA.slug;
  // The listing's chat room — the takedown tx's note fan-out target.
  await prisma.chatRoom.create({
    data: { listingId: listingAId, buyerId: adminId, sellerId: studentId },
    select: { id: true },
  });
  // Listing B: reported, then SELLER-deleted by the evidence-view test below.
  const listingB = await prisma.listing.create({
    data: {
      sellerId: studentId,
      slug: `admin-route-b-${suffix}`,
      title: "Admin route listing B",
      description: "Created by admin.routes.test.ts (B)",
      category: "MISC",
      price: 200_000,
      condition: "GOOD",
      hostel: "BH2",
    },
    select: { id: true, slug: true },
  });
  listingBId = listingB.id;
  listingBSlug = listingB.slug;

  // OPEN reports — distinct (reporter, target) triples (the D-08 partial unique).
  const reportA = await prisma.report.create({
    data: {
      reporterId: adminId,
      targetType: "LISTING",
      targetId: listingAId,
      reason: "SCAM_FRAUD",
      detail: "off-app payment request",
    },
    select: { id: true },
  });
  reportAId = reportA.id;
  const reportB = await prisma.report.create({
    data: {
      reporterId: studentId,
      targetType: "LISTING",
      targetId: listingBId,
      reason: "SPAM",
    },
    select: { id: true },
  });
  reportBId = reportB.id;
  const userReport = await prisma.report.create({
    data: {
      reporterId: adminId,
      targetType: "USER",
      targetId: studentId,
      reason: "HARASSMENT",
    },
    select: { id: true },
  });
  userReportId = userReport.id;

  adminCookie = await signIn(adminEmail);
  studentCookie = await signIn(studentEmail);
  branchAdminCookie = await signIn(branchAdminEmail);
});

afterAll(async () => {
  // Fixture-guarded child-first cleanup (01-REVIEW CRITICAL CR-01): a failed
  // beforeAll must never wipe the shared Neon dev branch. Messages → rooms →
  // listings (ChatRoom→Listing is RESTRICT), then the audit/report rows
  // (ModerationAction.adminId / Report.reporterId are RESTRICT), then the
  // OTP-flow rows and the fixture users.
  if (studentId) {
    await prisma.message.deleteMany({
      where: { room: { listing: { sellerId: studentId } } },
    });
    await prisma.chatRoom.deleteMany({
      where: { listing: { sellerId: studentId } },
    });
    await prisma.listing.deleteMany({ where: { sellerId: studentId } });
  }
  const userIds = [adminId, studentId, otherAdminId, branchAdminId].filter(
    (id) => typeof id === "string",
  );
  if (userIds.length > 0) {
    await prisma.report.deleteMany({ where: { reporterId: { in: userIds } } });
    await prisma.moderationAction.deleteMany({
      where: { adminId: { in: userIds } },
    });
    await prisma.otpCode.deleteMany({ where: { email: { in: usedEmails } } });
    await prisma.refreshToken.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await prisma.$disconnect();
});

describe("the admin guard chain (SAFE-02/D-02, T-06-04)", () => {
  it("answers 403 FORBIDDEN to a STUDENT session on EVERY admin route — server-authoritative over any client rendering", async () => {
    const probes = [
      request(app).get("/api/admin/reports"),
      request(app).post(`/api/admin/reports/${reportAId}/dismiss`),
      request(app).post(`/api/admin/listings/${listingAId}/takedown`),
      request(app).post(`/api/admin/users/${studentId}/ban`),
    ];
    for (const probe of probes) {
      const res = await probe.set("Cookie", studentCookie);
      expect(res.status).toBe(403);
      expect(errorResponseSchema.parse(res.body).error.code).toBe("FORBIDDEN");
    }
    // The STUDENT probes wrote nothing: the report is still OPEN, no audit row.
    expect(
      await prisma.report.count({ where: { id: reportAId, status: "OPEN" } }),
    ).toBe(1);
    expect(
      await prisma.moderationAction.count({ where: { adminId: studentId } }),
    ).toBe(0);
  });

  it("answers 401 UNAUTHORIZED to a visitor — requireAuth runs before the role check", async () => {
    const res = await request(app).get("/api/admin/reports");
    expect(res.status).toBe(401);
    expect(errorResponseSchema.parse(res.body).error.code).toBe("UNAUTHORIZED");
  });

  it("admits an ADMIN whose email is a BRANCH-DOMAIN address (GATE-04) — requireAdmin is a role-only gate on the fresh DB row, no email logic", async () => {
    // The fresh-row check (requireAuth re-reads the user on every request) sees an
    // ADMIN role on a @cse.lnmiit.ac.in row; the gate must pass it exactly like any
    // other ADMIN — no domain literal ever enters the middleware (requireAdmin.ts).
    const res = await request(app)
      .get("/api/admin/reports")
      .set("Cookie", branchAdminCookie);
    expect(res.status).toBe(200);
    expect(() => z.array(adminQueueRowSchema).parse(res.body)).not.toThrow();
  });
});

describe("GET /api/admin/reports — the queue read (SAFE-02)", () => {
  it("serves the ADMIN the schema-valid queue: reporter byline, reason, target block, newest-first", async () => {
    const res = await request(app)
      .get("/api/admin/reports")
      .set("Cookie", adminCookie);
    expect(res.status).toBe(200);
    const rows = z.array(adminQueueRowSchema).parse(res.body);
    // Newest-first order (the createdAt key, ISO strings sort lexically).
    const createdTimes = rows.map((row) => row.createdAt);
    expect([...createdTimes].sort().reverse()).toEqual(createdTimes);
    // The LISTING row: reporter byline (admins see who reported), reason + detail,
    // live target block, no USER block, OPEN → no resolution byline yet.
    const rowA = rows.find((row) => row.id === reportAId);
    expect(rowA).toMatchObject({
      targetType: "LISTING",
      targetId: listingAId,
      reason: "SCAM_FRAUD",
      detail: "off-app payment request",
      status: "OPEN",
      reporterName: "Admin Ada",
      resolvedAt: null,
    });
    expect(rowA?.listing).toMatchObject({
      slug: listingASlug,
      title: "Admin route listing A",
      price: 100_000,
      live: true,
      sellerId: studentId,
    });
    expect(rowA?.user).toBeNull();
    expect(rowA?.resolution).toBeNull();
    // The USER row: the target block carries the role the client needs to suppress
    // Ban on admins (Pitfall 2), and no listing block.
    const userRow = rows.find((row) => row.id === userReportId);
    expect(userRow).toMatchObject({
      targetType: "USER",
      targetId: studentId,
      status: "OPEN",
    });
    expect(userRow?.user).toMatchObject({
      displayName: "Student Sam",
      role: "STUDENT",
    });
    expect(userRow?.listing).toBeNull();
  });

  it("still renders a listing target that was SELLER-DELETED after the report — evidence with live:false (the tombstone-inclusive join)", async () => {
    // Build the fixture here: report first (already OPEN), then the seller deletes.
    await prisma.listing.update({
      where: { id: listingBId },
      data: { deletedAt: new Date() },
    });
    const res = await request(app)
      .get("/api/admin/reports")
      .set("Cookie", adminCookie);
    expect(res.status).toBe(200);
    const rows = z.array(adminQueueRowSchema).parse(res.body);
    const rowB = rows.find((row) => row.id === reportBId);
    expect(rowB?.status).toBe("OPEN");
    // The evidence degrades instead of breaking: title/price still render, live is false.
    expect(rowB?.listing).toMatchObject({
      slug: listingBSlug,
      title: "Admin route listing B",
      price: 200_000,
      live: false,
    });
  });
});

describe("POST /api/admin/reports/:id/dismiss (SAFE-02/D-04)", () => {
  it("flips ONLY the OPEN report and writes its own DISMISSED audit row; re-dismiss 409s", async () => {
    const res = await request(app)
      .post(`/api/admin/reports/${reportBId}/dismiss`)
      .set("Cookie", adminCookie);
    expect(res.status).toBe(200);
    // The row left OPEN with resolvedAt stamped...
    const reportRow = await prisma.report.findUnique({
      where: { id: reportBId },
      select: { status: true, resolvedAt: true },
    });
    expect(reportRow?.status).toBe("DISMISSED");
    expect(reportRow?.resolvedAt).not.toBeNull();
    // ...and the audit row attributes the dismissal to the acting admin (D-04).
    const action = await prisma.moderationAction.findFirst({
      where: {
        action: "DISMISSED",
        targetType: "LISTING",
        targetId: listingBId,
      },
    });
    expect(action?.adminId).toBe(adminId);
    // Re-dismiss: the WHERE status OPEN gate answers 409 CONFLICT.
    const again = await request(app)
      .post(`/api/admin/reports/${reportBId}/dismiss`)
      .set("Cookie", adminCookie);
    expect(again.status).toBe(409);
    expect(errorResponseSchema.parse(again.body).error.code).toBe("CONFLICT");
  });
});

describe("POST /api/admin/listings/:id/takedown + POST /api/admin/users/:id/ban — acks and guardrails (SAFE-03)", () => {
  it("takedown acks 200 and the queue row resolves with the TAKEDOWN byline (deep tx semantics in moderation.db.test.ts)", async () => {
    const res = await request(app)
      .post(`/api/admin/listings/${listingAId}/takedown`)
      .set("Cookie", adminCookie)
      .send({ note: "scam confirmed" });
    expect(res.status).toBe(200);
    const rowsRes = await request(app)
      .get("/api/admin/reports")
      .set("Cookie", adminCookie);
    const rows = z.array(adminQueueRowSchema).parse(rowsRes.body);
    const rowA = rows.find((row) => row.id === reportAId);
    expect(rowA?.status).toBe("ACTIONED");
    expect(rowA?.resolvedAt).not.toBeNull();
    expect(rowA?.resolution).toMatchObject({
      action: "TAKEDOWN",
      adminName: "Admin Ada",
    });
    // The tombstone surfaces through the same evidence view as live:false.
    expect(rowA?.listing).toMatchObject({ live: false });
  });

  it("banning yourself or an ADMIN-role target 409s BEFORE any write (Pitfall 2 — the server re-checks what the UI hides)", async () => {
    const selfBan = await request(app)
      .post(`/api/admin/users/${adminId}/ban`)
      .set("Cookie", adminCookie)
      .send({});
    expect(selfBan.status).toBe(409);
    expect(errorResponseSchema.parse(selfBan.body).error.code).toBe("CONFLICT");
    const adminBan = await request(app)
      .post(`/api/admin/users/${otherAdminId}/ban`)
      .set("Cookie", adminCookie)
      .send({});
    expect(adminBan.status).toBe(409);
    // Zero BAN audit rows for either rejected target — the guard fired pre-write.
    expect(
      await prisma.moderationAction.count({
        where: { action: "BAN", targetId: { in: [adminId, otherAdminId] } },
      }),
    ).toBe(0);
    expect(
      await prisma.user.count({
        where: { id: { in: [adminId, otherAdminId] }, bannedAt: null },
      }),
    ).toBe(2);
  });

  it("ban acks 200 and the queue's USER row resolves with the BAN byline (deep tx semantics in moderation.db.test.ts)", async () => {
    const res = await request(app)
      .post(`/api/admin/users/${studentId}/ban`)
      .set("Cookie", adminCookie)
      .send({ note: "repeated harassment" });
    expect(res.status).toBe(200);
    const rowsRes = await request(app)
      .get("/api/admin/reports")
      .set("Cookie", adminCookie);
    const rows = z.array(adminQueueRowSchema).parse(rowsRes.body);
    const userRow = rows.find((row) => row.id === userReportId);
    expect(userRow?.status).toBe("ACTIONED");
    expect(userRow?.resolution).toMatchObject({ action: "BAN" });
    expect(userRow?.user).toMatchObject({
      displayName: "Student Sam",
      role: "STUDENT",
    });
  });
});
