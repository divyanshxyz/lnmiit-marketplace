-- CreateEnum
CREATE TYPE "ListingStatus" AS ENUM ('AVAILABLE', 'RESERVED', 'SOLD', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "Condition" AS ENUM ('NEW', 'LIKE_NEW', 'GOOD', 'FAIR');

-- CreateEnum
CREATE TYPE "Hostel" AS ENUM ('BH1', 'BH2', 'BH3', 'BH4', 'GH');

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('STUDENT', 'ADMIN');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "displayName" TEXT,
    "hostel" "Hostel",
    "batch" INTEGER,
    "role" "UserRole" NOT NULL DEFAULT 'STUDENT',
    "tokenVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Listing" (
    "id" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "condition" "Condition" NOT NULL,
    "negotiable" BOOLEAN NOT NULL DEFAULT false,
    "hostel" "Hostel" NOT NULL,
    "status" "ListingStatus" NOT NULL DEFAULT 'AVAILABLE',
    "slug" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Listing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "Listing_status_createdAt_idx" ON "Listing"("status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "Listing_sellerId_createdAt_idx" ON "Listing"("sellerId", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "Listing" ADD CONSTRAINT "Listing_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Partial unique index (appended raw SQL — Prisma cannot express WHERE predicates, so the
-- `slug` column is declared plainly in schema.prisma and this index owns its uniqueness).
-- Demonstrates the partial-unique-index mechanics the Phase 4 offer backstop
-- ("UNIQUE(listing_id) WHERE status IN ('RESERVED','ACCEPTED')") reuses; the conditional-UPDATE
-- pattern (updateMany where id AND status=AVAILABLE, count 0 means 409) is recorded in
-- 01-ERD.md section 2, not coded here. The appended SQL lives INSIDE the migration file so
-- shadow-DB replay stays consistent.
CREATE UNIQUE INDEX "listings_slug_active_key" ON "Listing" ("slug") WHERE "deletedAt" IS NULL;
