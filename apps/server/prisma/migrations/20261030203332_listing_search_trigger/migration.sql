-- 03-01 Task 1 Part C (tracer, Rule 3 blocking fix): Prisma 7's schema-vs-database diff
-- engine cannot express (a) generated-column expressions — it reads the pg_attrdef entry
-- of a GENERATED ALWAYS column as a plain DEFAULT — nor (b) predicate-free custom
-- indexes. Left as generated, EVERY future `migrate dev` auto-generates a "fix" migration
-- (DROP INDEX "listings_search_idx"; ALTER COLUMN "search" DROP DEFAULT) that would
-- destroy the FTS setup — and could never apply, because Postgres rejects DROP DEFAULT
-- on a generated column. This migration lands the drift-free equivalent, keeping the
-- observable contract intact (same `search` tsvector column, same weighted vector, same
-- GIN index name, identical ts_rank queries in 03-03):
--   * DROP EXPRESSION converts the GENERATED ALWAYS column to a plain tsvector retaining
--     its computed values (Postgres 13+); the column type does not change.
--   * a BEFORE INSERT/UPDATE trigger maintains the same weighted vector (title=A,
--     description=B) on every write path — all Prisma creates/updates fire it.
--   * the GIN index becomes PARTIAL (WHERE "deletedAt" IS NULL): predicate indexes are
--     skipped by Prisma's diff engine (proven precedent — listings_slug_active_key from
--     the init migration stayed drift-free across every Phase 1/2 migrate dev run), and
--     every feed/search query filters "deletedAt" IS NULL (listing.repo invariant), so
--     the partial index is exactly the one the planner uses; tombstoned rows also stop
--     paying index rent. The previously-applied migration file is left byte-identical
--     (edited applied migrations trip the checksum check and force a reset — never).
ALTER TABLE "Listing" ALTER COLUMN "search" DROP EXPRESSION;

DROP INDEX "listings_search_idx";
CREATE INDEX "listings_search_idx" ON "Listing" USING GIN ("search") WHERE "deletedAt" IS NULL;

CREATE FUNCTION "listings_search_maintain"() RETURNS trigger AS $$
BEGIN
  NEW."search" :=
    setweight(to_tsvector('english', coalesce(NEW."title", '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW."description", '')), 'B');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "listings_search_maintain_trigger"
BEFORE INSERT OR UPDATE OF "title", "description" ON "Listing"
FOR EACH ROW EXECUTE FUNCTION "listings_search_maintain"();
