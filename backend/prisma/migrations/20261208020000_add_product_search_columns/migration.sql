-- Server-side catalog search. Lower-cased haystacks maintained by a trigger.

-- AlterTable
ALTER TABLE "products" ADD COLUMN "searchText" TEXT NOT NULL DEFAULT '';
ALTER TABLE "products" ADD COLUMN "tagsText" TEXT NOT NULL DEFAULT '';

-- searchText: title, slug, short description and tags (space separated)
-- tagsText:   tags joined by the unit separator chr(31), so a "contains" test
--             can never match across two different tags
CREATE OR REPLACE FUNCTION products_set_search_text() RETURNS trigger AS $$
BEGIN
  NEW."searchText" := lower(concat_ws(' ',
    NEW."title",
    NEW."slug",
    NEW."shortDescription",
    array_to_string(NEW."tags", ' ')
  ));
  NEW."tagsText" := lower(chr(31) || array_to_string(NEW."tags", chr(31)) || chr(31));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS products_search_text ON "products";
CREATE TRIGGER products_search_text
  BEFORE INSERT OR UPDATE OF "title", "slug", "shortDescription", "tags", "searchText", "tagsText" ON "products"
  FOR EACH ROW EXECUTE FUNCTION products_set_search_text();

-- Backfill
UPDATE "products" SET
  "searchText" = lower(concat_ws(' ', "title", "slug", "shortDescription", array_to_string("tags", ' '))),
  "tagsText" = lower(chr(31) || array_to_string("tags", chr(31)) || chr(31));

-- Optional trigram index for fast substring search. Managed databases that do
-- not allow the extension simply skip it: search still works (sequential
-- ILIKE), and the deploy never fails because of it.
DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_trgm;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_trgm not available (%): skipping trigram index', SQLERRM;
  END;

  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS "products_searchText_trgm_idx" ON "products" USING GIN ("searchText" gin_trgm_ops)';
  END IF;
END $$;
