-- Stock integrity + pre-orders. Additive only: new columns with defaults, a new
-- table and indexes. No existing data is changed or removed.

-- Order items: how many units were put back into stock, and how many pre-order
-- units are still waiting for stock.
ALTER TABLE "order_items" ADD COLUMN IF NOT EXISTS "restockedQty" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "order_items" ADD COLUMN IF NOT EXISTS "backorderedQty" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS "order_items_variantId_idx" ON "order_items"("variantId");

-- Products: optional pre-order note shown to customers
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "preorderNote" VARCHAR(160);

-- Back-in-stock / price-drop alert requests
CREATE TABLE IF NOT EXISTS "product_alerts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "contact" TEXT NOT NULL,
    "email" TEXT,
    "color" TEXT,
    "size" TEXT,
    "notifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "product_alerts_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "product_alerts_tenantId_productId_type_notifiedAt_idx" ON "product_alerts"("tenantId", "productId", "type", "notifiedAt");
DO $$ BEGIN
  ALTER TABLE "product_alerts" ADD CONSTRAINT "product_alerts_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "product_alerts" ADD CONSTRAINT "product_alerts_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
