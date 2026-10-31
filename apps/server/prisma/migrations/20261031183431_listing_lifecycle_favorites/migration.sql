-- AlterTable
ALTER TABLE "Listing" ADD COLUMN     "statusChangedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "Favorite" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Favorite_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Favorite_userId_createdAt_idx" ON "Favorite"("userId", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "Favorite_userId_listingId_key" ON "Favorite"("userId", "listingId");

-- AddForeignKey
ALTER TABLE "Favorite" ADD CONSTRAINT "Favorite_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Favorite" ADD CONSTRAINT "Favorite_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "Listing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- expiresAt backfill (04-01, Research Open Question 2 resolution): nothing set expiresAt
-- before this phase, so every existing row carries NULL and WORK-02's archive sweep
-- (WHERE expiresAt < now) would match nothing forever. Backfill non-tombstoned AVAILABLE
-- rows to createdAt + 30 days (LISTING_TTL_DAYS) so the FIRST sweep is meaningful
-- immediately; RESERVED/SOLD/ARCHIVED rows are seller-owned states the sweep never
-- targets (D-01), and tombstoned rows are invisible by definition.
UPDATE "Listing" SET "expiresAt" = "createdAt" + interval '30 days' WHERE "expiresAt" IS NULL AND "deletedAt" IS NULL AND "status" = 'AVAILABLE';
