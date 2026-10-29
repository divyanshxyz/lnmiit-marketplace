import type { ProfileUpdate } from "@lnm/shared";
import { prisma } from "../lib/prisma";

// Profile service (AUTH-04): the profile write is keyed EXCLUSIVELY on the caller's
// id from requireAuth — never on anything in the request body (ASVS V4; T-02-14).
// Edits remain free-form per D-04: hostel/batch/displayName are self-reported campus
// identity; abuse is the Phase 6 ban mechanism's job (tokenVersion already landed).

/** Update the caller's own profile columns; returns the fresh DB row. */
export async function updateProfile(userId: string, data: ProfileUpdate) {
  return prisma.user.update({
    where: { id: userId },
    data: {
      displayName: data.displayName,
      hostel: data.hostel,
      batch: data.batch,
    },
  });
}
