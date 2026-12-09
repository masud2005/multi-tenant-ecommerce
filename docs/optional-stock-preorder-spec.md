# Spec: Optional stock on product create (no hard-coded stock)

> **Audience:** an AI coding assistant or developer implementing this in the repo.
> **Status:** decisions are final (made by the store owner). Do not re-open them. Production is live, so keep the change small and safe.

## 1. Goal

Today, adding a product silently invents stock (`10`). The owner wants:

1. **No hard-coded stock anywhere.** If the owner does not enter stock, the stock is `0`.
2. A product whose stock was not given must **still be orderable** by customers (via the existing pre-order mechanism).
3. For such a product the **public storefront shows nothing about stock** (no "Pre-order" badge, no "Sold out", no "In stock", no "Only N left").
4. If the owner **does** enter stock (e.g. `25`), behaviour is exactly as today.
5. Existing products (the ones that already got `10`) are **not touched**.

## 2. Decisions already made (do NOT change)

| Topic | Decision |
|---|---|
| Representation of "no stock given" | Plain `0`. **No `null`, no schema change, no Prisma migration.** |
| How such products stay orderable | Existing pre-order flow: store setting `preordersEnabled` **and** product `preorder = true`. |
| New products | `preorder` defaults to **`true`**. |
| Public UI for orderable-with-no-stock | Show **nothing** about stock/pre-order. Order button works normally. |
| Existing products/data | Leave unchanged. No data migration, no SQL updates. |
| Out of scope | Negative-stock reporting changes, null stock, video upload, admin inventory redesign. |

## 3. How it works today (reference, verified in code)

- DB: `product_variants.stock Int @default(0)` — `backend/prisma/schema/product.prisma:104`.
- Order flow: `backend/src/modules/customer/order/order.service.ts` (~L349-363) calls `StockService.change()` with `requireAvailable: !preorder`, where `preorder = preordersOn && variant.product.preorder`.
  - `preorder` true → stock may go below zero (units "owed"), order succeeds.
  - `preorder` false and stock < qty → `BadRequestException('Item stock changed...')`.
- `preordersOn` comes from `StockService.preordersEnabled(tenantId)` (`backend/src/shared/stock/stock.service.ts`, reads store settings `preordersEnabled`).
- Create product (`backend/src/modules/owner/product/product.service.ts`):
  - With variants: `stock: v.stock ?? 0` (~L215).
  - **Without variants: hard-coded `stock: 10`** (~L229). ← must go.
  - `preorder: dto.preorder ?? false` (~L300).
- Editor (`frontend/src/components/dashboard/admin/products/ProductEditor.tsx`):
  - `generateVariants` sets **`stock: 10`** (~L306). ← must go.
  - `blankProduct` (~L47) has no `preorder` default (so effectively false).
  - Save payload sends `stock: Number(v.stock || 0)` (~L377) and `preorder: Boolean(p.preorder)` (~L404).
- Storefront stock UI:
  - `frontend/src/utils/pricing.ts` → `variantStockState()`: `qty <= 0` → `'preorder'` if `p.preorder` else `'out'`.
  - `frontend/src/components/store/product/ProductCard.tsx` (~L42-52): badge "Sold out" / "Pre-order".
  - `frontend/src/components/store/product/ProductDetailView.tsx` (~L258, L525-555, L579-605): "Only N left", "In stock — ready to ship", "Pre-order · {note}", "Sold out", button label "Pre-order now".

## 4. Required changes

### 4.1 Backend

1. `backend/src/modules/owner/product/product.service.ts`
   - Default single variant (no variants given): `stock: 10` → `stock: 0`.
   - `preorder: dto.preorder ?? false` → `dto.preorder ?? true` (create only; leave update as is).
2. `backend/src/modules/owner/product/dto/create-product.dto.ts`
   - `CreateProductVariantDto.stock`: make **optional** (`@IsOptional()`, keep `@IsInt()`, `@Type(() => Number)`) and add `@Min(0)`. Update the Swagger `default` to `0`. (Service already does `v.stock ?? 0`.)
   - `CreateProductDto.preorder`: Swagger `default: true`.
3. Do **not** touch `update-product.dto.ts` semantics, `StockService`, or the Prisma schema.
4. If CSV import creates products through another code path, apply the same rule: empty stock column → `0`, no invented numbers. (File: `frontend/src/app/(dashboard)/admin/products/import/page.tsx` and whatever backend route it calls.)

### 4.2 Admin editor (`ProductEditor.tsx`)

1. `generateVariants`: `stock: 10` → `stock: 0`.
2. `blankProduct`: add `preorder: true` (new products only; do not change how existing products load — they keep their saved value).
3. Stock input (~L935-945): allow the field to be empty while typing; empty means `0` on save. Keep digits-only filtering.
4. Save payload keeps sending the number (`0` when empty). No change needed beyond the above.
5. Nice-to-have (optional): helper text under the pre-order switch such as "On by default so products without stock can still be ordered."

### 4.3 Storefront (public site) — hide stock info for "orderable, no stock"

Rule (single source of truth, implement it in `utils/pricing.ts` and reuse):

```
available <= 0 AND product.preorder === true
  → state "untracked": orderable, show NO stock text, NO badge
available <= 0 AND product.preorder === false
  → "out" (Sold out, cannot order)       // unchanged
available > 0
  → existing in_stock / low behaviour    // unchanged
```

1. `utils/pricing.ts`: add a state (e.g. `'untracked'`) or a helper `showStockInfo(p, v)`; `variantStockState` must return it instead of `'preorder'` for the case above.
2. `ProductCard.tsx`: no "Pre-order" badge in that state (fall through to discount / New / none).
3. `ProductDetailView.tsx`:
   - In the stock line (~L525-555): render nothing for the `untracked` state.
   - Exception: if the owner typed a `preorderNote`, show only that note text (no "Pre-order ·" prefix is required, but keeping the note is fine). If the note is empty, show nothing.
   - Add-to-cart button must stay enabled; label should be the normal "Add to cart" (not "Pre-order now") in this state.
   - `isOut` (~L258) stays false for this state (already true because `product.preorder`).
4. Search the other storefront places that read stock/preorder and apply the same rule so nothing leaks "Pre-order"/"Sold out"/counts for this state:
   `components/store/cart/MiniCart.tsx`, `app/(store)/cart/page.tsx`, `components/store/checkout/OrderSummarySection.tsx`, `components/store/shared/CompareDrawer.tsx`, `components/store/shop/filters/AvailabilityFilter.tsx`, `components/store/shop/hooks/useShopProducts.ts` (availability filter must treat these products as available), `contexts/store/useStoreCatalog.ts`, `app/(store)/wishlist/page.tsx`, `components/store/account/orders/detail/OrderItemsSection.tsx`.
   Use `grep -rn "preorder\|stock\|available(" frontend/src/components/store frontend/src/app/\(store\) frontend/src/utils` to find them all.
5. Backend responses that mask stock for customers (`product.service.ts` ~L40-66, `Math.max(0, v.stock)`) can stay as is.

### 4.4 Prerequisite to verify (not code)

Store setting **pre-orders must be enabled** (`preordersEnabled`). If it is off, products with stock `0` are NOT orderable (this is existing, correct behaviour). Confirm it is on in production before relying on this flow; do not auto-enable it from code.

## 5. Must NOT do

- Do not change `stock` to nullable; no Prisma migration.
- Do not modify or backfill existing products/variants.
- Do not change `StockService` / order flow logic.
- Do not remove the real pre-order feature (note field, switch, labels when owner configured it) — only suppress stock text for the `untracked` state.
- Do not leave any literal `10` as a stock default anywhere (`grep -rn "stock: 10" backend/src frontend/src`).

## 6. Acceptance criteria

1. Create a product **without variants and without stock** → variant row has `stock = 0`, product `preorder = true`.
2. Create a product with generated variants, leave stock empty → saved as `0`, not `10`.
3. Public product page for (1)/(2): no stock text, no badge; "Add to cart" works; checkout succeeds; order is created (stock goes to `-qty`, expected).
4. Create a product with stock `25`, preorder default on → public page shows normal stock behaviour (e.g. "In stock — ready to ship"); selling reduces the number.
5. Product with explicit `preorder = false` and stock `0` → "Sold out", cannot order.
6. Existing products (stock 10) behave exactly as before.
7. `cd backend && npx tsc --noEmit && npx jest` and `cd frontend && npx tsc --noEmit && npx eslint src` pass.
8. `grep -rn "stock: 10" backend/src frontend/src` returns nothing relevant.

## 7. Manual test script

1. Admin → Products → New → fill title, price, category; no variants; Save & publish.
2. Open the product on the store: confirm nothing about stock is shown; add to cart; checkout (COD).
3. Admin → Orders: order exists. Admin → Inventory: variant shows negative stock (expected in this model).
4. Repeat with a variant product with stock `5` and confirm "Only N left" appears at ≤3 and sold-out behaviour at 0 when preorder is switched off.

## 8. Known trade-offs (accepted by the owner)

- "Stock not given" and "stock 0" are the same value in the DB.
- Stock goes negative for such products as orders arrive; if stock is added later, owed units are filled first.
- Public site hides stock info for them, so customers never see a pre-order message unless the owner writes a pre-order note.
