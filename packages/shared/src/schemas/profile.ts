import { z } from "zod";

// Profile contract (AUTH-04) — consumed by PUT /users/me (02-04) and rendered by the
// 02-05 complete-profile form. The shared contract owns the wire values; the Prisma
// Hostel enum deliberately duplicates them for storage (02-RESEARCH.md AUTH-04 row).
// batch is the ENTRY YEAR (A8) — the "2023–27" display format is a rendering concern.

export const profileUpdateSchema = z.object({
  displayName: z.string().trim().min(1).max(40),
  hostel: z.enum(["BH1", "BH2", "BH3", "BH4", "GH"]),
  batch: z.number().int().min(2023).max(2026),
});

export type ProfileUpdate = z.infer<typeof profileUpdateSchema>;
