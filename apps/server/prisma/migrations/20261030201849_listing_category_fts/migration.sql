/*
  Warnings:

  - Changed the type of `category` on the `Listing` table. No cast exists, the column would be dropped and recreated, which cannot be done if there is data, since the column is required.

*/
-- CreateEnum
CREATE TYPE "ListingCategory" AS ENUM ('CYCLES', 'TEXTBOOKS', 'ROOM_ESSENTIALS', 'COOLERS_FANS', 'ELECTRONICS', 'LAB_GEAR', 'SPORTS', 'TICKETS_EVENTS', 'MISC');

-- AlterTable (edited per 03-01 Task 1 Part C: Prisma's generated DROP+ADD for `category`
-- is replaced with the safe USING cast — a drop/recreate would lose data if any row
-- held an out-of-enum value instead of failing loudly (Pitfall 4). The dev branch was
-- pre-checked empty (SELECT DISTINCT "category" FROM "Listing" → 0 rows), but the cast
-- form is kept as the durable, replay-safe shape. Prisma's `ADD COLUMN "search" tsvector`
-- is also removed from this block — the appended statement below creates `search` as the
-- GENERATED column (a plain ADD here would collide with it on replay).
ALTER TABLE "Listing" ALTER COLUMN "category" TYPE "ListingCategory" USING "category"::"ListingCategory";

-- CreateTable
CREATE TABLE "ListingImage" (
    "id" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "publicId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL,

    CONSTRAINT "ListingImage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ListingImage_listingId_sortOrder_idx" ON "ListingImage"("listingId", "sortOrder");

-- AddForeignKey
ALTER TABLE "ListingImage" ADD CONSTRAINT "ListingImage_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "Listing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Appended raw SQL (Prisma cannot express generated columns or GIN indexes — same
-- precedent as the init migration's partial unique index). Two-arg
-- to_tsvector('english', …) is REQUIRED: generated columns allow immutable functions
-- only, and the single-arg form reads default_text_search_config (non-immutable).
-- Title weighted A, description B (DISC-03: title ranks over description).
ALTER TABLE "Listing" ADD COLUMN "search" tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('english', coalesce("title", '')), 'A') ||
  setweight(to_tsvector('english', coalesce("description", '')), 'B')
) STORED;
CREATE INDEX "listings_search_idx" ON "Listing" USING GIN ("search");
