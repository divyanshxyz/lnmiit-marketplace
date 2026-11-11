import { env } from "../config/env";
import { prisma } from "../lib/prisma";

// D-01 (06-03): the boot-time role sync over the ADMIN_EMAILS env allowlist — the ONE
// levers-to-roles bridge. Runs ONCE at boot, fire-and-forget AFTER server.listen
// (index.ts — BR-06-1: the sync must never gate startup); shutdown order is untouched
// (no new worker exists). The allowlist is the
// single admin lever: promote every email in it, demote every ADMIN not in it. Users
// not yet signed up are simply absent from the User table — the verifyOtp role stamp
// (Pitfall 8, otp.service.ts) promotes them at their first correct OTP entry WITHOUT a
// restart. An empty allowlist (the shipped .env default) is inert by design: promote
// matches nothing and demote strips every ADMIN — no admins, dashboard inert, NOT a
// boot failure. Rotation = edit .env + restart (the SWEEP_DRY_RUN discipline).
//
// Extracted to a service module — not inline in index.ts — so the promote / demote /
// absent-email cases are unit-testable (admin-sync.service.test.ts) and the
// composition root stays wiring-only.
//
// Lowercase storage invariant (CR-01 collateral closure): the legs' exact-match
// `in` / `notIn` above are sound because EVERY User.email row is lowercase —
// enforced for new rows by campusEmail's contract transform
// (packages/shared/src/schemas/auth.ts) + the otp.service entry canonicalization,
// and for pre-existing rows by the 20261105202343_lowercase_user_emails backfill
// migration (which also aligns them with the already-lowercased env allowlist).
// No runtime normalization is added here on purpose — the storage invariant IS the
// fix; if a consumer ever breaks the invariant, these legs silently miss again.
export async function syncAdminRoles(): Promise<void> {
  const allow = new Set(env.ADMIN_EMAILS);
  // Promote: every allowlisted email with a User row becomes ADMIN.
  await prisma.user.updateMany({
    where: { email: { in: [...allow] } },
    data: { role: "ADMIN" },
  });
  // Demote: every ADMIN whose email is no longer allowlisted returns to STUDENT.
  // Exact-match notIn semantics are byte-unchanged (GATE-04) — the result is only
  // captured for observability (D-08, 15-03): a sweep that strips >0 rows logs the
  // count with the [boot] marker so a misconfigured rotation (or the empty-allowlist
  // strip-all) is visible in boot output instead of silently landing.
  const demoted = await prisma.user.updateMany({
    where: { role: "ADMIN", email: { notIn: [...allow] } },
    data: { role: "STUDENT" },
  });
  if (demoted.count > 0) {
    console.log(
      `[boot] admin sync: demoted ${demoted.count} ADMIN row(s) not in the allowlist`,
    );
  }
}
