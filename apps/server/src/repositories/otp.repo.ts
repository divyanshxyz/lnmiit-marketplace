import { prisma } from "../lib/prisma";

// First repository-layer file (C-S-R pattern): all OtpCode data access lives here,
// over the prisma singleton — never construct a client. `updateMany` + count is the
// house atomic-conditional tool (foundation.db.test.ts convention).
const OTP_SELECT = {
  id: true,
  email: true,
  codeHash: true,
  attempts: true,
  expiresAt: true,
  consumedAt: true,
  createdAt: true,
} as const;

export async function createOtp(data: {
  email: string;
  codeHash: string;
  expiresAt: Date;
}) {
  return prisma.otpCode.create({ data, select: OTP_SELECT });
}

/** Invalidates every unconsumed code for the email ("check the latest email" copy). */
export async function invalidatePriorUnconsumed(email: string) {
  return prisma.otpCode.updateMany({
    where: { email, consumedAt: null },
    data: { consumedAt: new Date() },
  });
}

/** Latest row for the email — powers both the 60s resend cooldown and verify. */
export async function latestOtpFor(email: string) {
  return prisma.otpCode.findFirst({
    where: { email },
    orderBy: { createdAt: "desc" },
    select: OTP_SELECT,
  });
}

/**
 * Atomic single-use consume: updateMany with the consumedAt-null + attempts guard is
 * the serialization point — count 0 means a concurrent verify already won (or the row
 * was invalidated mid-flight).
 */
export async function consumeOtp(id: string) {
  return prisma.otpCode.updateMany({
    where: { id, consumedAt: null, attempts: { lt: 5 } },
    data: { consumedAt: new Date() },
  });
}

export async function incrementAttempts(id: string) {
  return prisma.otpCode.update({
    where: { id },
    data: { attempts: { increment: 1 } },
    select: { attempts: true },
  });
}
