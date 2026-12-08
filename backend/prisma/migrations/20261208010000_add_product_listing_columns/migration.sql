-- Denormalized listing columns so the catalog can be filtered, sorted and
-- paginated entirely in the database. Values are kept correct by triggers, so
-- every write path (admin, checkout, inventory, returns, imports, raw SQL)
-- stays consistent without application code having to remember it.

-- AlterTable
ALTER TABLE "products" ADD COLUMN "effectivePrice" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "products" ADD COLUMN "isOnSale" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "products" ADD COLUMN "availableStock" INTEGER NOT NULL DEFAULT 0;

-- 1) Price helpers, computed on every insert / update of a product row
CREATE OR REPLACE FUNCTION products_set_price_helpers() RETURNS trigger AS $$
BEGIN
  NEW."effectivePrice" := COALESCE(NEW."salePrice", NEW."price");
  NEW."isOnSale" := NEW."salePrice" IS NOT NULL AND NEW."salePrice" < NEW."price";
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS products_price_helpers ON "products";
CREATE TRIGGER products_price_helpers
  BEFORE INSERT OR UPDATE OF "price", "salePrice", "effectivePrice", "isOnSale" ON "products"
  FOR EACH ROW EXECUTE FUNCTION products_set_price_helpers();

-- 2) Available stock, recomputed whenever a variant changes
CREATE OR REPLACE FUNCTION products_recompute_available_stock(p_id TEXT) RETURNS void AS $$
BEGIN
  UPDATE "products" p
  SET "availableStock" = COALESCE((
    SELECT SUM(GREATEST(v."stock" - v."reserved", 0))
    FROM "product_variants" v
    WHERE v."productId" = p_id AND v."deletedAt" IS NULL AND v."enabled" = true
  ), 0)
  WHERE p."id" = p_id;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION product_variants_sync_available_stock() RETURNS trigger AS $$
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    PERFORM products_recompute_available_stock(NEW."productId");
  END IF;
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND OLD."productId" IS DISTINCT FROM NEW."productId") THEN
    PERFORM products_recompute_available_stock(OLD."productId");
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS product_variants_available_stock ON "product_variants";
CREATE TRIGGER product_variants_available_stock
  AFTER INSERT OR UPDATE OR DELETE ON "product_variants"
  FOR EACH ROW EXECUTE FUNCTION product_variants_sync_available_stock();

-- 3) Backfill existing rows
UPDATE "products" SET
  "effectivePrice" = COALESCE("salePrice", "price"),
  "isOnSale" = ("salePrice" IS NOT NULL AND "salePrice" < "price");

UPDATE "products" p SET "availableStock" = COALESCE((
  SELECT SUM(GREATEST(v."stock" - v."reserved", 0))
  FROM "product_variants" v
  WHERE v."productId" = p."id" AND v."deletedAt" IS NULL AND v."enabled" = true
), 0);

-- CreateIndex
CREATE INDEX "products_tenantId_status_effectivePrice_idx" ON "products"("tenantId", "status", "effectivePrice");

-- CreateIndex
CREATE INDEX "products_tenantId_status_sold_idx" ON "products"("tenantId", "status", "sold");
