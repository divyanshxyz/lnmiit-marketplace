-- AUTH-08 (16-01): additive nullable column for the Google identity anchor — stores
-- Google's immutable OIDC `sub` (sub-first lookup; the email links a row ONCE).
-- No backfill: Postgres unique indexes allow multiple NULLs, so every OTP-only
-- row stays NULL and no existing User row is touched.
-- AlterTable
ALTER TABLE "User" ADD COLUMN     "googleId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "User_googleId_key" ON "User"("googleId");
