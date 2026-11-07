// Seed fixture sellers (07-02, D-09) — PLAIN DATA ONLY: no imports, no side effects at
// module import time. This file is the D-10 review artifact: the user reads it (and
// listings.ts) BEFORE the seeder ever runs against live Neon (the real run waits for
// plan 07-05).
//
// Un-loggability (T-07-04): every email ends in ".invalid" (RFC 2606 reserves the TLD —
// no mailbox can exist there), and none ends in the campus domain suffix owned by
// packages/shared/src/schemas/auth.ts (CAMPUS_DOMAIN — its literal is deliberately kept
// OUT of this file so the verify grep stays meaningful), so the campus gate rejects any
// OTP request for these addresses before any rate-limit/cooldown/mail work. A fixture
// seller can never log in, never receive mail, and can never collide with a real
// student's address. seed-data.test.ts pins the invariant in BOTH directions against
// the shared gate's CAMPUS_DOMAIN literal.
//
// D-09 role clause: NO role field here — the schema default STUDENT applies and the
// ADMIN account stays out of the catalog (admin promotion rides the ADMIN_EMAILS boot
// sync, never the seed).
//
// D-09 second-seller clause: the user's REAL account is deliberately NOT in this file —
// it is a real, owner-loggable account and must stay outside the un-loggable fixture
// set. It joins the seller set via plan 07-05 Task 3's deployed smoke (real signup +
// smoke listing). 9 fixture sellers is the phase-wide count 07-05's live-DB gate
// asserts; 9 fixtures + the real account = the full D-09 seller surface.

export type SeedUser = {
  email: string;
  displayName: string;
  hostel: "BH1" | "BH2" | "BH3" | "BH4" | "GH";
  batch: number;
};

export const SEED_USERS: SeedUser[] = [
  {
    email: "seller01@seed.invalid",
    displayName: "Aarav Sharma",
    hostel: "BH1",
    batch: 2026,
  },
  {
    email: "seller02@seed.invalid",
    displayName: "Diya Patel",
    hostel: "GH",
    batch: 2026,
  },
  {
    email: "seller03@seed.invalid",
    displayName: "Rohan Mehta",
    hostel: "BH3",
    batch: 2026,
  },
  {
    email: "seller04@seed.invalid",
    displayName: "Ananya Iyer",
    hostel: "GH",
    batch: 2025,
  },
  {
    email: "seller05@seed.invalid",
    displayName: "Kabir Singh",
    hostel: "BH2",
    batch: 2024,
  },
  {
    email: "seller06@seed.invalid",
    displayName: "Ishita Bansal",
    hostel: "BH3",
    batch: 2026,
  },
  {
    email: "seller07@seed.invalid",
    displayName: "Vihaan Gupta",
    hostel: "BH4",
    batch: 2023,
  },
  {
    email: "seller08@seed.invalid",
    displayName: "Meera Joshi",
    hostel: "BH1",
    batch: 2022,
  },
  {
    email: "seller09@seed.invalid",
    displayName: "Arjun Nair",
    hostel: "BH4",
    batch: 2025,
  },
];
