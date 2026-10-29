import { prisma } from "../lib/prisma";

// RefreshToken data access (02-04): ALL row mutations are conditional updateMany /
// create / deleteMany — the house atomicity tool (foundation.db.test.ts convention).
// There is deliberately NO unconditional plain `update` on refreshToken rows here:
// the consume-and-count pair is the ONLY serialization point for rotation, and a
// plain unconditional write would reopen the check-then-write race.

/**
 * THE atomic consume (the rotation serialization point): a conditional updateMany on
 * consumedAt IS NULL + unexpired — the returned count decides race vs theft. Never
 * findUnique-then-update; two concurrent consumers cannot both see count 1.
 */
export async function consumeToken(tokenHash: string, now: Date) {
  return prisma.refreshToken.updateMany({
    where: { tokenHash, consumedAt: null, expiresAt: { gt: now } },
    data: { consumedAt: now },
  });
}

export async function findByHash(tokenHash: string) {
  return prisma.refreshToken.findUnique({ where: { tokenHash } });
}

/** Revokes every still-live row of the family (theft response / logout). */
export async function revokeFamily(familyId: string, now: Date) {
  return prisma.refreshToken.updateMany({
    where: { familyId, consumedAt: null },
    data: { consumedAt: now },
  });
}

/** The next row in an existing family — rotation stays inside the family (D-03). */
export async function createSuccessor(data: {
  userId: string;
  familyId: string;
  tokenHash: string;
  expiresAt: Date;
}) {
  return prisma.refreshToken.create({
    data,
    select: { id: true, familyId: true },
  });
}

/** logout-all (Pitfall 5): refresh rows need their own kill alongside tokenVersion. */
export async function deleteAllForUser(userId: string) {
  return prisma.refreshToken.deleteMany({ where: { userId } });
}

/** Test-assertion helper: live rows remaining in a family. */
export async function countUnconsumedInFamily(familyId: string) {
  return prisma.refreshToken.count({ where: { familyId, consumedAt: null } });
}
