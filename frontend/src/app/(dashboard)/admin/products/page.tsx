'use client';


import { asApiError } from '@/lib/api-error';
import React, { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  Download,
  Plus,
  Search,
  Tag,
  Upload,
  RefreshCw,
  Loader2,
  MoreVertical,
  Pencil,
  ExternalLink,
  Copy,
  Trash2,
  ArrowUpDown,
  Check,
} from 'lucide-react';
import { PageHeader } from '@/components/dashboard/shared/PageHeader';
import { DataTable, type Column } from '@/components/dashboard/shared/DataTable';
import { BulkBar } from '@/components/dashboard/shared/BulkBar';
import { GuardedButton } from '@/components/dashboard/shared/GuardedButton';
import { Tabs } from '@/components/ui/Tabs';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { Pagination } from '@/components/ui/Pagination';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { ConfirmDeleteDialog } from '@/components/ui/ConfirmDeleteDialog';
import { ProductArrangeList } from '@/components/dashboard/admin/products/ProductArrangeList';
import { useReorderSaver } from '@/hooks/useReorderSaver';
import { applySubsetOrder } from '@/lib/reorder';
import { productPrice, productStock, LOW_STOCK_THRESHOLD } from '@/utils/pricing';
import { formatBDT } from '@/utils/format';
import type { Product, ProductStatus } from '@/types';
import { productService, categoryService, CategoryResponseData } from '@/services';
import type { ProductListQuery, ProductStatusCounts } from '@/services/product-service';
import type { PaginatedMeta } from '@/types';

type Tab = 'all' | ProductStatus;
const PAGE_SIZE = 25;
const statusTone = { published: 'success', draft: 'neutral', archived: 'warning' } as const;

const PRODUCT_DELETE_CONSEQUENCES = [
  'All variants, images, inventory and reviews will be deleted.',
  'It will be removed from collections, carts and wishlists.',
  'Past orders keep their item details (title, SKU, price).',
  'Tip: use Archive instead if you only want to hide it from the store.',
];

function ProductRowActionMenu({
  product,
  onRefresh,
}: {
  product: Product;
  onRefresh: () => void;
}) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      await productService.deleteProduct(product.id);
      toast.success(`"${product.title}" has been permanently deleted`);
      setConfirmOpen(false);
      onRefresh();
    } catch (err: unknown) {
      toast.error(asApiError(err).message || 'Failed to delete product');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDuplicate = () => {
    setIsOpen(false);
    router.push(`/admin/products/new?duplicate=${encodeURIComponent(product.id)}`);
  };

  return (
    <div className="relative inline-block text-left" ref={menuRef} onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label="Product actions"
        className="flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-ink-muted transition-all duration-150 hover:border-line hover:bg-subtle hover:text-ink hover:shadow-xs focus:outline-none cursor-pointer"
        title="More actions"
      >
        <MoreVertical className="h-4 w-4" />
      </button>

      {isOpen && (
        <div className="absolute right-0 top-full mt-1 z-40 w-44 rounded-xl border border-line bg-surface p-1 shadow-xl backdrop-blur-md animate-in fade-in zoom-in-95 duration-100 text-left">
          <button
            type="button"
            onClick={() => {
              setIsOpen(false);
              router.push(`/admin/products/${product.id}`);
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-ink transition-colors hover:bg-subtle cursor-pointer"
          >
            <Pencil className="h-3.5 w-3.5 text-ink-muted" />
            <span>Edit Product</span>
          </button>

          <a
            href={`/products/${product.slug}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setIsOpen(false)}
            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-ink transition-colors hover:bg-subtle cursor-pointer"
          >
            <ExternalLink className="h-3.5 w-3.5 text-ink-muted" />
            <span>Preview in Store</span>
          </a>

          <button
            type="button"
            onClick={handleDuplicate}
            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-ink transition-colors hover:bg-subtle cursor-pointer"
          >
            <Copy className="h-3.5 w-3.5 text-ink-muted" />
            <span>Duplicate as Draft</span>
          </button>

          <div className="my-1 border-t border-line/60" />

          <button
            type="button"
            onClick={() => {
              setIsOpen(false);
              setConfirmOpen(true);
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-danger transition-colors hover:bg-danger/10 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5 text-danger" />
            <span>Delete Product</span>
          </button>
        </div>
      )}

      <ConfirmDeleteDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={handleDelete}
        loading={isDeleting}
        entityLabel="product"
        entityName={product.title}
        consequences={PRODUCT_DELETE_CONSEQUENCES}
      />
    </div>
  );
}

export default function AdminProductsPage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('all');
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('all');
  const [stock, setStock] = useState<'all' | 'low' | 'out'>('all');
  const [selected, setSelected] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const search = useDebouncedValue(q.trim(), 350);

  // Live Database States (one server page at a time)
  const [liveProducts, setLiveProducts] = useState<Product[]>([]);
  const [meta, setMeta] = useState<PaginatedMeta | null>(null);
  const [statusCounts, setStatusCounts] = useState<ProductStatusCounts | null>(null);
  const [dbCategories, setDbCategories] = useState<CategoryResponseData[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  // Filters are applied on the server; this is the query for the current view
  const listQuery = useMemo<ProductListQuery>(
    () => ({
      status: tab,
      search: search || undefined,
      category: cat,
      stock: stock === 'all' ? undefined : stock,
    }),
    [tab, search, cat, stock],
  );

  // Any filter change starts again from page 1 (reset during render: no extra request)
  const [prevQuery, setPrevQuery] = useState(listQuery);
  if (prevQuery !== listQuery) {
    setPrevQuery(listQuery);
    setPage(1);
    setSelected([]);
  }

  useEffect(() => {
    categoryService
      .getCategories()
      .then((res) => {
        if (res?.data) setDbCategories(res.data);
      })
      .catch(() => {});
  }, []);

  const requestId = useRef(0);
  const loadData = useCallback(async () => {
    const id = ++requestId.current;
    setIsLoading(true);
    try {
      const res = await productService.listProducts({ ...listQuery, page, limit: PAGE_SIZE });
      if (id !== requestId.current) return; // a newer request is in flight
      // Page beyond the end (e.g. after deleting the last items): step back
      if (res.items.length === 0 && page > 1 && res.meta.totalPages < page) {
        setPage(Math.max(1, res.meta.totalPages));
        return;
      }
      setLiveProducts(res.items);
      setMeta(res.meta);
      if (res.statusCounts) setStatusCounts(res.statusCounts);
      setLoadError(false);
    } catch (err) {
      if (id !== requestId.current) return;
      console.error('Failed to load products from database:', err);
      setLoadError(true);
    } finally {
      if (id === requestId.current) setIsLoading(false);
    }
  }, [listQuery, page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Drag & drop arrange mode: products load in their manual order
  const [arrangeMode, setArrangeMode] = useState(false);
  const { saveOrder, isSaving: isSavingOrder } = useReorderSaver({
    save: productService.reorderProducts,
    onError: loadData,
    label: 'Product',
  });
  const handleReorder = (orderedIds: string[]) => {
    setLiveProducts((prev) => applySubsetOrder(prev, orderedIds, (p) => p.id));
    saveOrder(orderedIds);
  };

  const products = liveProducts;

  // Process Category List for Filter Dropdown
  const categoryFilterOptions = useMemo(() => {
    if (dbCategories.length > 0) {
      const parents = dbCategories.filter((c) => !c.parentId);
      return parents.map((c) => ({ key: c.slug || c.id, name: c.name }));
    }
    return [];
  }, [dbCategories]);

  const rows = products;
  const totalProducts = statusCounts?.all ?? meta?.total ?? products.length;

  const bulk = async (status: ProductStatus) => {
    try {
      const backendStatus = status === 'published' ? 'PUBLISHED' : status === 'archived' ? 'ARCHIVED' : 'DRAFT';
      await Promise.all(
        selected.map((id) =>
          productService.updateProduct(id, { status: backendStatus })
        )
      );
      toast.success(`${selected.length} products updated to ${status}`);
      setSelected([]);
      loadData();
    } catch (err: unknown) {
      toast.error(asApiError(err).message || 'Failed to update selected products');
      loadData();
    }
  };

  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);

  // Permanently delete all selected products; keeps the failed ones selected
  const handleBulkDelete = async () => {
    setIsBulkDeleting(true);
    try {
      const ids = [...selected];
      const results = await Promise.allSettled(ids.map((id) => productService.deleteProduct(id)));
      const failedIds = ids.filter((_, i) => results[i].status === 'rejected');
      const deletedCount = ids.length - failedIds.length;

      if (deletedCount > 0) {
        toast.success(
          `${deletedCount} product${deletedCount === 1 ? '' : 's'} permanently deleted`
        );
      }
      if (failedIds.length > 0) {
        const firstError = results.find((r) => r.status === 'rejected') as
          | PromiseRejectedResult
          | undefined;
        toast.error(
          `${failedIds.length} product${failedIds.length === 1 ? '' : 's'} could not be deleted: ${
            asApiError(firstError?.reason).message || 'Unknown error'
          }`
        );
      }

      setSelected(failedIds);
      setBulkDeleteOpen(false);
      loadData();
    } finally {
      setIsBulkDeleting(false);
    }
  };

  const columns: Column<Product>[] = [
    {
      key: 'p',
      header: 'Product',
      render: (p) => (
        <span className="flex items-center gap-3">
          {p.images?.[0] ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={p.images[0]}
              alt={p.title}
              className="h-11 w-9 rounded object-cover border border-line/60"
            />
          ) : loadError ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-center" role="alert">
              <p className="text-sm text-ink-muted">Products could not be loaded from the server.</p>
              <button
                type="button"
                onClick={loadData}
                className="text-sm font-medium text-ink underline underline-offset-4"
              >
                Try again
              </button>
            </div>
          ) : (
            <span className="h-11 w-9 rounded border border-line/60 bg-subtle" />
          )}
          <span>
            <span className="block font-medium text-ink">{p.title}</span>
            <span className="block text-xs text-ink-muted">
              {p.variants?.length || 0} variants · {p.brand}
            </span>
          </span>
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (p) => (
        <Badge tone={statusTone[p.status] || 'neutral'} dot>
          {p.status ? p.status[0].toUpperCase() + p.status.slice(1) : 'Draft'}
        </Badge>
      ),
    },
    {
      key: 'stock',
      header: 'Inventory',
      render: (p) => {
        const s = productStock(p);
        if (p.preorder) return <span className="text-info font-medium">Pre-order</span>;
        return (
          <span
            className={
              s === 0
                ? 'text-danger font-medium'
                : s <= LOW_STOCK_THRESHOLD * 2
                ? 'text-warning font-medium'
                : 'text-ink'
            }
          >
            {s} in stock
          </span>
        );
      },
    },
    {
      key: 'cat',
      header: 'Category',
      render: (p) => {
        const matchedCat = categoryFilterOptions.find((c) => c.key === p.category);
        return (
          <span className="text-ink-muted">
            {matchedCat?.name || p.category}
            {p.subcategory ? ` / ${p.subcategory}` : ''}
          </span>
        );
      },
      hideOnMobile: true,
    },
    {
      key: 'price',
      header: 'Price',
      align: 'right',
      render: (p) => (
        <span className="tabular-nums font-medium text-ink">
          {formatBDT(productPrice(p))}
          {p.salePrice && (
            <span className="ml-1.5 text-xs text-ink-muted line-through">
              {formatBDT(p.price)}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'sold',
      header: 'Sold · 30d',
      align: 'right',
      render: (p) => <span className="tabular-nums text-ink-muted">{p.sold ?? 0}</span>,
      hideOnMobile: true,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (p) => <ProductRowActionMenu product={p} onRefresh={loadData} />,
    },
  ];

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="Products"
        description={`${totalProducts} product${totalProducts === 1 ? '' : 's'}`}
        actions={
          <>
            <button
              type="button"
              onClick={loadData}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-subtle/50 transition-colors cursor-pointer shadow-xs disabled:opacity-50"
              title="Refresh product list"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <GuardedButton
              module="products"
              action="update"
              variant={arrangeMode ? 'primary' : 'secondary'}
              size="sm"
              disabled={isLoading || rows.length < 2}
              onClick={() => {
                setSelected([]);
                setArrangeMode((v) => !v);
              }}
            >
              {arrangeMode ? (
                <>
                  <Check className="h-4 w-4" aria-hidden /> Done arranging
                </>
              ) : (
                <>
                  <ArrowUpDown className="h-4 w-4" aria-hidden /> Arrange order
                </>
              )}
            </GuardedButton>
            <GuardedButton
              module="products"
              action="create"
              variant="secondary"
              size="sm"
              to="/admin/products/import"
            >
              <Upload className="h-4 w-4" aria-hidden /> Import
            </GuardedButton>
            <GuardedButton
              module="products"
              action="export"
              variant="secondary"
              size="sm"
              disabled={!meta?.total}
              onClick={async () => {
                // Export every product matching the current filters, not just this page
                const exportRows: Product[] = [];
                try {
                  for (let p = 1; p <= 500; p++) {
                    const res = await productService.listProducts({ ...listQuery, page: p, limit: 100 });
                    exportRows.push(...res.items);
                    if (!res.meta.hasNextPage || res.items.length === 0) break;
                  }
                } catch (err: unknown) {
                  toast.error(asApiError(err).message || 'Failed to export products');
                  return;
                }
                const headers = [
                  'Title',
                  'Status',
                  'Category',
                  'Brand',
                  'Price',
                  'Stock',
                  'SKU',
                  'Sold',
                ];
                const csvRows = [headers.join(',')];
                for (const p of exportRows) {
                  const skus = (p.variants || []).map((v) => v.sku).filter(Boolean).join('; ');
                  csvRows.push(
                    [
                      `"${(p.title || '').replace(/"/g, '""')}"`,
                      `"${p.status || ''}"`,
                      `"${(p.category || '').replace(/"/g, '""')}"`,
                      `"${(p.brand || '').replace(/"/g, '""')}"`,
                      `"${productPrice(p)}"`,
                      `"${productStock(p)}"`,
                      `"${skus.replace(/"/g, '""')}"`,
                      `"${p.sold ?? 0}"`,
                    ].join(','),
                  );
                }
                const blob = new Blob([csvRows.join('\n')], {
                  type: 'text/csv;charset=utf-8;',
                });
                const url = URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = `products_${new Date().toISOString().slice(0, 10)}.csv`;
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
                URL.revokeObjectURL(url);
                toast.success(`Exported ${exportRows.length} products`);
              }}
            >
              <Download className="h-4 w-4" aria-hidden /> Export
            </GuardedButton>
            <GuardedButton module="products" action="create" size="sm" to="/admin/products/new">
              <Plus className="h-4 w-4" aria-hidden /> Add product
            </GuardedButton>
          </>
        }
      />

      <div className="rounded-lg border border-line bg-surface overflow-hidden shadow-xs">
        <div className="px-4 pt-2">
          <Tabs
            value={tab}
            onChange={(t) => {
              setTab(t as Tab);
              setSelected([]);
            }}
            tabs={[
              { value: 'all', label: 'All', count: statusCounts?.all },
              { value: 'published', label: 'Published', count: statusCounts?.PUBLISHED },
              { value: 'draft', label: 'Draft', count: statusCounts?.DRAFT },
              { value: 'archived', label: 'Archived', count: statusCounts?.ARCHIVED },
            ]}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <div className="relative w-full sm:w-auto sm:min-w-[200px] flex-1">
            <Search
              className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden
            />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search title, SKU or brand…"
              aria-label="Search products"
              className="h-9 w-full rounded-md border border-line bg-canvas pl-8 pr-3 text-sm text-ink placeholder:text-ink-muted focus:border-clay focus:outline-none"
            />
          </div>
          <select
            aria-label="Category"
            value={cat}
            onChange={(e) => setCat(e.target.value)}
            className="h-9 w-full sm:w-auto rounded-md border border-line bg-surface px-2.5 text-sm text-ink focus:outline-none"
          >
            <option value="all">All categories</option>
            {categoryFilterOptions.map((c) => (
              <option key={c.key} value={c.key}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Stock"
            value={stock}
            onChange={(e) => setStock(e.target.value as typeof stock)}
            className="h-9 w-full sm:w-auto rounded-md border border-line bg-surface px-2.5 text-sm text-ink focus:outline-none"
          >
            <option value="all">Any stock level</option>
            <option value="low">Low stock</option>
            <option value="out">Out of stock</option>
          </select>
        </div>

        {isLoading && rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-ink-muted gap-2">
            <Loader2 className="h-6 w-6 animate-spin text-clay" />
            <p className="text-xs">Loading products from database...</p>
          </div>
        ) : arrangeMode ? (
          <ProductArrangeList
            products={rows}
            isFiltered={(meta?.total ?? rows.length) !== rows.length || listQuery.status !== 'all' || !!listQuery.search || listQuery.category !== 'all' || !!listQuery.stock}
            isSaving={isSavingOrder}
            onReorder={handleReorder}
          />
        ) : (
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(p) => p.id}
            onRowClick={(p) => router.push(`/admin/products/${p.id}`)}
            selectable
            selected={selected}
            onSelectedChange={setSelected}
            empty={
              <EmptyState
                icon={Tag}
                title="No products match"
                description="Adjust filters or add a new product."
              />
            }
            mobileCard={(p) => (
              <div className="flex items-center gap-3">
                {p.images?.[0] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={p.images[0]}
                    alt={p.title}
                    className="h-12 w-10 rounded object-cover"
                  />
                ) : (
                  <span className="h-12 w-10 rounded bg-subtle" />
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-ink truncate">{p.title}</p>
                  <p className="text-xs text-ink-muted">
                    {productStock(p)} in stock · {formatBDT(productPrice(p))}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={statusTone[p.status] || 'neutral'}>{p.status}</Badge>
                  <ProductRowActionMenu product={p} onRefresh={loadData} />
                </div>
              </div>
            )}
          />
        )}

        {meta && meta.totalPages > 1 && (
          <Pagination
            className="border-t border-line px-4 pt-3 pb-3"
            currentPage={page}
            totalPages={meta.totalPages}
            totalItems={meta.total}
            pageSize={meta.limit}
            onPageChange={(p) => {
              setSelected([]);
              setPage(p);
            }}
          />
        )}
      </div>

      <BulkBar count={arrangeMode ? 0 : selected.length} onClear={() => setSelected([])}>
        <button onClick={() => bulk('published')}>Publish</button>
        <button onClick={() => bulk('draft')}>Set as draft</button>
        <button onClick={() => bulk('archived')}>Archive</button>
        <button
          onClick={() => setBulkDeleteOpen(true)}
          className="text-danger hover:text-danger/80"
        >
          Delete ({selected.length})
        </button>
      </BulkBar>

      <ConfirmDeleteDialog
        open={bulkDeleteOpen}
        onClose={() => setBulkDeleteOpen(false)}
        onConfirm={handleBulkDelete}
        loading={isBulkDeleting}
        entityLabel={selected.length === 1 ? 'product' : 'products'}
        entityName={`${selected.length} selected product${selected.length === 1 ? '' : 's'}`}
        consequences={PRODUCT_DELETE_CONSEQUENCES}
      />
    </div>
  );
}
