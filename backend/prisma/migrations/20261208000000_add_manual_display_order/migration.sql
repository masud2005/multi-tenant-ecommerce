-- Manual (drag & drop) display ordering for products, brands, categories and collections.

-- AlterTable
ALTER TABLE "products" ADD COLUMN "order" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "brands" ADD COLUMN "order" INTEGER NOT NULL DEFAULT 0;

-- Backfill: freeze the CURRENT display order into explicit, gap-free positions (0..n-1)
-- so nothing moves on the storefront or admin after this migration.

-- Products were listed newest first
UPDATE "products" AS p
SET "order" = r.pos
FROM (
  SELECT "id", (ROW_NUMBER() OVER (PARTITION BY "tenantId" ORDER BY "createdAt" DESC, "id" ASC) - 1)::int AS pos
  FROM "products"
) AS r
WHERE p."id" = r."id";

-- Brands were listed newest first
UPDATE "brands" AS b
SET "order" = r.pos
FROM (
  SELECT "id", (ROW_NUMBER() OVER (PARTITION BY "tenantId" ORDER BY "createdAt" DESC, "id" ASC) - 1)::int AS pos
  FROM "brands"
) AS r
WHERE b."id" = r."id";

-- Categories are ordered among siblings (same parent) by order ASC, createdAt DESC
UPDATE "categories" AS c
SET "order" = r.pos
FROM (
  SELECT "id", (ROW_NUMBER() OVER (PARTITION BY "tenantId", "parentId" ORDER BY "order" ASC, "createdAt" DESC, "id" ASC) - 1)::int AS pos
  FROM "categories"
) AS r
WHERE c."id" = r."id";

-- Collections by order ASC, createdAt DESC
UPDATE "collections" AS c
SET "order" = r.pos
FROM (
  SELECT "id", (ROW_NUMBER() OVER (PARTITION BY "tenantId" ORDER BY "order" ASC, "createdAt" DESC, "id" ASC) - 1)::int AS pos
  FROM "collections"
) AS r
WHERE c."id" = r."id";

-- CreateIndex
CREATE INDEX "products_tenantId_order_idx" ON "products"("tenantId", "order");

-- CreateIndex
CREATE INDEX "brands_tenantId_order_idx" ON "brands"("tenantId", "order");

-- CreateIndex
CREATE INDEX "categories_tenantId_parentId_order_idx" ON "categories"("tenantId", "parentId", "order");

-- CreateIndex
CREATE INDEX "collections_tenantId_order_idx" ON "collections"("tenantId", "order");
