'use client';


import { asApiError } from '@/lib/api-error';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { toast } from 'sonner';
import { Download, RefreshCw, Search } from 'lucide-react';
import { PageHeader } from '@/components/dashboard/shared/PageHeader';
import { GuardedButton } from '@/components/dashboard/shared/GuardedButton';
import { Tabs } from '@/components/ui/Tabs';
import { Button } from '@/components/ui/button';
import { cn } from '@/utils/cn';
import { Pagination } from '@/components/ui/Pagination';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import {
  inventoryService,
  type InventoryOverviewData,
  type InventoryVariantItem,
  type StockMovementItem,
} from '@/services/inventory-service';
import { InventoryStatsCards } from './InventoryStatsCards';
import { InventoryFilters, type StockFilterType } from './InventoryFilters';
import { InventoryTable } from './InventoryTable';
import { InventoryLedgerTable } from './InventoryLedgerTable';
import { AdjustStockModal, type AdjustModalTarget } from './AdjustStockModal';

type Tab = 'stock' | 'ledger';

const PAGE_SIZE = 25;

const REASON_MAP: Record<string, string> = {
  Received: 'RECEIVED',
  Correction: 'CORRECTION',
  Damaged: 'DAMAGED',
  'Lost / stolen': 'LOST_STOLEN',
  'Physical count': 'PHYSICAL_COUNT',
  'Returned to stock': 'RETURN',
};

const REASON_LABEL: Record<string, string> = {
  RECEIVED: 'Received',
  CORRECTION: 'Correction',
  DAMAGED: 'Damaged',
  LOST_STOLEN: 'Lost / stolen',
  PHYSICAL_COUNT: 'Physical count',
  RETURN: 'Returned to stock',
  ORDER: 'Order',
  RESERVED: 'Reserved',
  RELEASED: 'Released',
};

function mapMovementReason(reason: string) {
  const key = String(reason || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_');
  if (REASON_LABEL[key]) return REASON_LABEL[key];
  // API may already return humanized text like "Lost stolen"
  return reason || '—';
}

export function InventoryManager() {
  const [tab, setTab] = useState<Tab>('stock');
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedQuery = useDebouncedValue(searchQuery.trim(), 350);
  const [stockFilter, setStockFilter] = useState<StockFilterType>('all');
  const [page, setPage] = useState(1);
  const [ledgerPage, setLedgerPage] = useState(1);
  const [ledgerTotalPages, setLedgerTotalPages] = useState(1);
  const [ledgerTotal, setLedgerTotal] = useState(0);
  const [ledgerSearch, setLedgerSearch] = useState('');
  const debouncedLedgerSearch = useDebouncedValue(ledgerSearch.trim(), 350);
  // A new ledger search starts again from page 1 (reset during render)
  const [prevLedgerSearch, setPrevLedgerSearch] = useState(debouncedLedgerSearch);
  if (prevLedgerSearch !== debouncedLedgerSearch) {
    setPrevLedgerSearch(debouncedLedgerSearch);
    setLedgerPage(1);
  }
  const [exporting, setExporting] = useState(false);

  const [inventoryData, setInventoryData] = useState<InventoryOverviewData | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [adjustTarget, setAdjustTarget] = useState<AdjustModalTarget | null>(null);
  const [ledger, setLedger] = useState<StockMovementItem[]>([]);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState<string | null>(null);

  // Filters are applied on the server; this is the query for the current view
  const listQuery = useMemo(
    () => ({
      search: debouncedQuery || undefined,
      stockStatus: stockFilter,
    }),
    [debouncedQuery, stockFilter],
  );

  // Any filter change starts again from page 1 (reset during render: no extra request)
  const [prevQuery, setPrevQuery] = useState(listQuery);
  if (prevQuery !== listQuery) {
    setPrevQuery(listQuery);
    setPage(1);
  }

  const requestId = useRef(0);
  const fetchInventory = useCallback(
    async (isSilent = false) => {
      const id = ++requestId.current;
      if (!isSilent) setLoading(true);
      try {
        const res = await inventoryService.getOverview({
          ...listQuery,
          page,
          limit: PAGE_SIZE,
        });
        if (id !== requestId.current) return; // a newer request is in flight

        if (res && res.data) {
          const p = res.data.pagination;
          // Page beyond the end: step back
          if (res.data.items.length === 0 && page > 1 && p && p.totalPages < page) {
            setPage(Math.max(1, p.totalPages));
            return;
          }
          setInventoryData(res.data);
        } else {
          setInventoryData(null);
        }
      } catch (err: unknown) {
        if (id !== requestId.current) return;
        console.error('Failed to fetch inventory:', err);
        setInventoryData(null);
        toast.error(asApiError(err).message || 'Failed to load inventory data');
      } finally {
        if (id === requestId.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [listQuery, page],
  );

  const ledgerRequestId = useRef(0);
  const fetchLedger = useCallback(async () => {
    const id = ++ledgerRequestId.current;
    setLedgerLoading(true);
    setLedgerError(null);
    try {
      const res = await inventoryService.getMovementsPage({
        page: ledgerPage,
        limit: PAGE_SIZE,
        search: debouncedLedgerSearch || undefined,
      });
      if (id !== ledgerRequestId.current) return;
      const items = Array.isArray(res?.data?.items) ? res.data.items : [];
      const p = res?.data?.pagination;
      if (items.length === 0 && ledgerPage > 1 && p && p.totalPages < ledgerPage) {
        setLedgerPage(Math.max(1, p.totalPages));
        return;
      }
      setLedgerTotalPages(Math.max(1, p?.totalPages ?? 1));
      setLedgerTotal(p?.total ?? res?.data?.total ?? items.length);
      setLedger(
        items.map((m) => ({
          ...m,
          at: typeof m.at === 'string' ? m.at : String(m.at),
          reason: mapMovementReason(m.reason),
        })),
      );
    } catch (err: unknown) {
      if (id !== ledgerRequestId.current) return;
      console.error('Failed to fetch stock movements:', err);
      setLedger([]);
      setLedgerError(asApiError(err).message || 'Failed to load stock movements');
      toast.error(asApiError(err).message || 'Failed to load stock movements');
    } finally {
      if (id === ledgerRequestId.current) setLedgerLoading(false);
    }
  }, [ledgerPage, debouncedLedgerSearch]);

  useEffect(() => {
    fetchInventory();
  }, [fetchInventory]);

  useEffect(() => {
    if (tab === 'ledger') {
      fetchLedger();
    }
  }, [tab, fetchLedger]);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    await fetchInventory(true);
    if (tab === 'ledger') {
      await fetchLedger();
    }
    toast.success('Inventory refreshed');
  };

  const handleOpenAdjust = (item: InventoryVariantItem) => {
    const variantLabel =
      [item.color, item.size].filter(Boolean).join(' / ') || item.sku;
    setAdjustTarget({
      pid: item.product.id,
      vid: item.id,
      label: `${item.product.title} · ${variantLabel}`,
      current: item.stock,
    });
  };

  const handleSaveAdjust = async ({
    target,
    delta,
    reason,
    reference,
    note,
  }: {
    target: AdjustModalTarget;
    delta: number;
    reason: string;
    reference: string;
    note: string;
  }) => {
    const reasonEnum = REASON_MAP[reason] || 'CORRECTION';
    const type: 'ADD' | 'SUBTRACT' | 'SET' = delta >= 0 ? 'ADD' : 'SUBTRACT';
    const quantity = Math.abs(delta);

    try {
      const res = await inventoryService.adjustStock({
        variantId: target.vid,
        type,
        quantity,
        reason: reasonEnum,
        ref: reference || undefined,
        note: note || undefined,
      });

      const updatedStock =
        res?.data?.variant?.stock ?? target.current + delta;
      if (inventoryData) {
        const updatedItems = inventoryData.items.map((item) =>
          item.id === target.vid ? { ...item, stock: updatedStock } : item,
        );
        setInventoryData({
          ...inventoryData,
          items: updatedItems,
        });
      }

      // The ledger is paginated on the server: reload it (newest first)
      if (tab === 'ledger') {
        if (ledgerPage === 1) {
          await fetchLedger();
        } else {
          setLedgerPage(1);
        }
      }

      toast.success(
        res?.message ||
          `Stock ${delta > 0 ? '+' : ''}${delta} (${reason}) saved`,
      );
      setAdjustTarget(null);
      fetchInventory(true);
    } catch (err: unknown) {
      console.error('Failed to adjust stock:', err);
      toast.error(asApiError(err).message || 'Failed to adjust stock in database');
    }
  };

  const items = inventoryData?.items ?? [];

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="Inventory"
        description="Available = on hand − reserved in unpaid/unfulfilled orders. Overselling is blocked at checkout."
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={handleManualRefresh}
              disabled={refreshing || loading || ledgerLoading}
              className="gap-2"
            >
              <RefreshCw
                className={cn('h-4 w-4', refreshing && 'animate-spin')}
              />
              Refresh
            </Button>
            <GuardedButton
              module="inventory"
              action="export"
              variant="secondary"
              size="sm"
              disabled={!items.length || exporting}
              onClick={async () => {
                // Export every matching row, not just the visible page
                setExporting(true);
                let exportItems: InventoryVariantItem[] = [];
                try {
                  exportItems = await inventoryService.getAllVariants(listQuery);
                } catch (err: unknown) {
                  toast.error(asApiError(err).message || 'Failed to export inventory');
                  return;
                } finally {
                  setExporting(false);
                }
                const headers = [
                  'Product',
                  'SKU',
                  'Color',
                  'Size',
                  'Stock',
                  'Reserved',
                  'Available',
                  'Low threshold',
                ];
                const csvRows = [headers.join(',')];
                for (const v of exportItems) {
                  const available = Math.max(0, (v.stock || 0) - (v.reserved || 0));
                  csvRows.push(
                    [
                      `"${(v.product?.title || '').replace(/"/g, '""')}"`,
                      `"${(v.sku || '').replace(/"/g, '""')}"`,
                      `"${(v.color || '').replace(/"/g, '""')}"`,
                      `"${(v.size || '').replace(/"/g, '""')}"`,
                      `"${v.stock}"`,
                      `"${v.reserved}"`,
                      `"${available}"`,
                      `"${v.lowStockThreshold ?? ''}"`,
                    ].join(','),
                  );
                }
                const blob = new Blob([csvRows.join('\n')], {
                  type: 'text/csv;charset=utf-8;',
                });
                const url = URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = `inventory_${new Date().toISOString().slice(0, 10)}.csv`;
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
                URL.revokeObjectURL(url);
                toast.success(`Exported ${exportItems.length} variants`);
              }}
            >
              <Download className="h-4 w-4" aria-hidden /> Export
            </GuardedButton>
          </>
        }
      />

      <InventoryStatsCards
        stats={inventoryData?.stats ?? null}
        loading={loading}
      />

      <div className="rounded-lg border border-line bg-surface shadow-xs">
        <div className="flex flex-wrap items-end justify-between gap-3 px-4 pt-2">
          <Tabs
            value={tab}
            onChange={(val) => setTab(val as Tab)}
            tabs={[
              { value: 'stock', label: 'Stock levels' },
              { value: 'ledger', label: 'Movement ledger' },
            ]}
          />
        </div>

        {tab === 'stock' && (
          <>
            <InventoryFilters
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              stockFilter={stockFilter}
              onStockFilterChange={setStockFilter}
            />

            <InventoryTable
              items={items}
              loading={loading}
              totalCount={inventoryData?.pagination.total ?? items.length}
              currentPage={page}
              totalPages={inventoryData?.pagination.totalPages ?? 1}
              searchQuery={searchQuery}
              stockFilter={stockFilter}
              onAdjustClick={handleOpenAdjust}
              pageSize={inventoryData?.pagination.limit ?? PAGE_SIZE}
              onPageChange={setPage}
            />
          </>
        )}

        {tab === 'ledger' && (
          <>
            <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
              <div className="relative w-full sm:w-auto sm:min-w-[200px] flex-1">
                <Search
                  className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                  aria-hidden
                />
                <input
                  value={ledgerSearch}
                  onChange={(e) => setLedgerSearch(e.target.value)}
                  placeholder="Search SKU, product, reference, note or staff…"
                  aria-label="Search stock movements"
                  className="h-9 w-full rounded-md border border-line-strong bg-surface pl-8 pr-3 text-sm text-ink placeholder:text-ink-muted focus:border-clay focus:outline-none"
                />
              </div>
            </div>
            <InventoryLedgerTable
              movements={ledger}
              loading={ledgerLoading}
              error={ledgerError}
              searchQuery={debouncedLedgerSearch}
            />
            {!ledgerError && ledgerTotalPages > 1 && (
              <Pagination
                className="border-t border-line px-4 pt-3 pb-3"
                currentPage={ledgerPage}
                totalPages={ledgerTotalPages}
                totalItems={ledgerTotal}
                pageSize={PAGE_SIZE}
                itemLabel="movements"
                onPageChange={setLedgerPage}
              />
            )}
          </>
        )}
      </div>

      <AdjustStockModal
        target={adjustTarget}
        onClose={() => setAdjustTarget(null)}
        onSave={handleSaveAdjust}
      />
    </div>
  );
}
