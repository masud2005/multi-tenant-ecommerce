'use client';


import { asApiError } from '@/lib/api-error';
import React, { useMemo, useState, useEffect, useCallback, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import Link from 'next/link';
import { Download, Search, ShoppingCart, RefreshCw, Loader2, Eye, ChevronRight } from 'lucide-react';
import { useStore } from '@/contexts/StoreContext';
import { useAdmin } from '@/contexts/AdminContext';
import { orderService, type OwnerOrderQueryParams } from '@/services/order-service';
import { PageHeader } from '@/components/dashboard/shared/PageHeader';
import { DataTable, type Column } from '@/components/dashboard/shared/DataTable';
import { BulkBar } from '@/components/dashboard/shared/BulkBar';
import { GuardedButton } from '@/components/dashboard/shared/GuardedButton';
import { Tabs } from '@/components/ui/Tabs';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/button';
import { PaymentMark } from '@/components/ui/PaymentMark';
import { EmptyState } from '@/components/ui/EmptyState';
import { Pagination } from '@/components/ui/Pagination';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { fulfillmentMeta, orderStatusMeta } from '@/utils/status';
import { formatBDT, formatDateTime } from '@/utils/format';
import type { PaginatedMeta } from '@/types/api';
import type { Order, OrderStatus, PaymentMethod } from '@/types/commerce';

type Tab = 'all' | 'unfulfilled' | 'unpaid' | 'packed' | 'shipped' | 'preorder' | 'returns' | 'closed';

const PAGE_SIZE = 25;
const EXPORT_PAGE_SIZE = 100;

function OrdersContent() {
  const { setOrderStatus } = useStore();
  const { actor } = useAdmin();
  const router = useRouter();
  const searchParams = useSearchParams();
  const tab = (searchParams.get('tab') as Tab) ?? 'all';

  const [q, setQ] = useState('');
  const [method, setMethod] = useState<'all' | PaymentMethod>('all');
  const [channel, setChannel] = useState<'all' | 'online' | 'manual'>('all');
  const [selected, setSelected] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const search = useDebouncedValue(q.trim(), 350);

  // Real backend order data state
  const [liveOrders, setLiveOrders] = useState<Order[]>([]);
  const [meta, setMeta] = useState<PaginatedMeta | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [isBulkUpdating, setIsBulkUpdating] = useState(false);
  const [serverCounts, setServerCounts] = useState<{
    all: number;
    unfulfilled: number;
    unpaid: number;
    packed: number;
    shipped: number;
    preorder?: number;
    returns: number;
    closed: number;
  }>({
    all: 0,
    unfulfilled: 0,
    unpaid: 0,
    packed: 0,
    shipped: 0,
    returns: 0,
    closed: 0,
  });

  // Filters are applied on the server; this is the query for the current view
  const listQuery = useMemo<OwnerOrderQueryParams>(
    () => ({
      search: search || undefined,
      tab: tab !== 'all' ? tab : undefined,
      paymentMethod: method !== 'all' ? method : undefined,
      channel: channel !== 'all' ? channel : undefined,
    }),
    [search, tab, method, channel],
  );

  // Any filter change starts again from page 1 (reset during render: no extra request)
  const [prevQuery, setPrevQuery] = useState(listQuery);
  if (prevQuery !== listQuery) {
    setPrevQuery(listQuery);
    setPage(1);
    setSelected([]);
  }

  // Fetch one page of store orders from the backend
  const requestId = useRef(0);
  const fetchOrders = useCallback(async () => {
    const id = ++requestId.current;
    setIsLoading(true);
    try {
      const res = await orderService.getOwnerOrders({
        ...listQuery,
        page,
        limit: PAGE_SIZE,
      });
      if (id !== requestId.current) return; // a newer request is in flight

      if (res?.data?.orders) {
        const pagination = res.data.pagination;
        const totalPages = Math.max(0, Number(pagination?.totalPages) || 0);
        // Page beyond the end (e.g. after orders moved tab): step back
        if (res.data.orders.length === 0 && page > 1 && totalPages < page) {
          setPage(Math.max(1, totalPages));
          return;
        }
        setLiveOrders(res.data.orders);
        const total = Number(pagination?.total) || 0;
        const limit = Number(pagination?.limit) || PAGE_SIZE;
        setMeta({
          total,
          page,
          limit,
          totalPages,
          hasNextPage: page < totalPages,
          hasPreviousPage: page > 1,
        });
        if (res.data.counts) {
          setServerCounts(res.data.counts);
        }
      } else {
        setLiveOrders([]);
        setMeta(null);
        toast.error('Could not load orders');
      }
    } catch (err: unknown) {
      if (id !== requestId.current) return;
      console.warn('Could not fetch owner orders from backend:', err);
      setLiveOrders([]);
      setMeta(null);
      toast.error(asApiError(err).message || 'Could not load orders');
    } finally {
      if (id === requestId.current) setIsLoading(false);
    }
  }, [listQuery, page]);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  const rows = liveOrders;

  // Bulk status update with backend synchronization
  const bulkStatus = async (status: OrderStatus, label: string) => {
    if (selected.length === 0) return;
    setIsBulkUpdating(true);
    try {
      await Promise.allSettled(
        selected.map((id) =>
          orderService.updateOwnerOrderStatus(id, {
            status,
            note: label,
          })
        )
      );

      selected.forEach((id) => setOrderStatus(id, status, { label, by: actor }));
      toast.success(`${selected.length} orders marked as ${orderStatusMeta[status].label.toLowerCase()}`);
      setSelected([]);
      fetchOrders();
    } catch (err: unknown) {
      toast.error('Some orders could not be updated on the server');
    } finally {
      setIsBulkUpdating(false);
    }
  };

  const columns: Column<Order>[] = [
    {
      key: 'num',
      header: 'Order',
      render: (o) => (
        <Link
          href={`/admin/orders/${o.id}`}
          onClick={(e) => e.stopPropagation()}
          className="font-medium text-ink hover:text-clay hover:underline inline-flex items-center gap-1"
        >
          {o.number}
        </Link>
      ),
    },
    {
      key: 'date',
      header: 'Date',
      render: (o) => <span className="text-ink-muted">{formatDateTime(o.createdAt)}</span>,
      hideOnMobile: true,
    },
    {
      key: 'cust',
      header: 'Customer',
      render: (o) => (
        <div>
          <p className="text-ink font-medium">{o.customerName}</p>
          <p className="text-xs text-ink-muted">{o.shippingAddress?.district || o.shippingAddress?.area}</p>
        </div>
      ),
    },
    {
      key: 'channel',
      header: 'Channel',
      render: (o) => <span className="text-ink-muted">{o.channel === 'manual' ? 'Admin' : 'Online store'}</span>,
      hideOnMobile: true,
    },
    {
      key: 'total',
      header: 'Total',
      align: 'right',
      render: (o) => <span className="tabular-nums font-medium text-ink">{formatBDT(o.total)}</span>,
    },
    {
      key: 'pay',
      header: 'Payment',
      render: (o) => (
        <span className="inline-flex items-center" title={`Payment method: ${o.paymentMethod}`}>
          <PaymentMark method={o.paymentMethod} />
        </span>
      ),
    },
    {
      key: 'ful',
      header: 'Fulfillment',
      render: (o) => (
        <Badge tone={fulfillmentMeta[o.fulfillmentStatus]?.tone || 'neutral'} dot>
          {fulfillmentMeta[o.fulfillmentStatus]?.label || o.fulfillmentStatus}
        </Badge>
      ),
      hideOnMobile: true,
    },
    {
      key: 'status',
      header: 'Status',
      render: (o) => (
        <Badge tone={orderStatusMeta[o.status]?.tone || 'neutral'}>
          {orderStatusMeta[o.status]?.label || o.status}
        </Badge>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      align: 'right',
      render: (o) => (
        <Button
          variant="secondary"
          size="sm"
          href={`/admin/orders/${o.id}`}
          onClick={(e) => e.stopPropagation()}
          className="cursor-pointer h-7 px-2.5 text-xs inline-flex items-center gap-1 hover:border-clay hover:text-clay"
        >
          <Eye className="h-3.5 w-3.5" aria-hidden />
          <span>View</span>
        </Button>
      ),
    },
  ];

  // Tab counters come from the server (current search/filters, every tab)
  const count = (t: Tab) => serverCounts[t] ?? 0;

  const totalOrdersCount = serverCounts.all;
  const unfulfilledCount = count('unfulfilled');

  // Fetch every order matching the current view (walks all pages)
  const fetchAllMatchingOrders = async (): Promise<Order[]> => {
    const all: Order[] = [];
    let p = 1;
    let totalPages = 1;
    while (p <= totalPages) {
      const res = await orderService.getOwnerOrders({
        ...listQuery,
        page: p,
        limit: EXPORT_PAGE_SIZE,
      });
      const batch = res?.data?.orders;
      if (!Array.isArray(batch)) {
        throw new Error(res?.message || 'Could not load orders for export');
      }
      all.push(...batch);
      totalPages = Math.max(1, Number(res?.data?.pagination?.totalPages) || 1);
      if (batch.length === 0) break;
      p += 1;
      if (p > 500) break;
    }
    return all;
  };

  // CSV export of all orders matching the current filters
  const handleExportOrders = async () => {
    if (!meta || meta.total === 0) {
      toast.error('No orders to export in current view');
      return;
    }

    setIsExporting(true);
    let exportRows: Order[];
    try {
      exportRows = await fetchAllMatchingOrders();
    } catch (err: unknown) {
      toast.error(asApiError(err).message || 'Could not export orders');
      setIsExporting(false);
      return;
    }
    setIsExporting(false);
    if (exportRows.length === 0) {
      toast.error('No orders to export in current view');
      return;
    }

    const headers = [
      'Order Number',
      'Date & Time',
      'Customer Name',
      'Phone',
      'District',
      'Address',
      'Items Count',
      'Items Summary',
      'Subtotal',
      'Delivery Charge',
      'Discount',
      'Total Amount',
      'Payment Method',
      'Payment Status',
      'Order Status',
      'Fulfillment Status',
      'Courier',
      'Tracking Number',
    ];

    const csvRows = [headers.join(',')];

    for (const o of exportRows) {
      const itemsSummary = o.items.map((i) => `${i.title} (${i.qty}x)`).join('; ');
      const address = [o.shippingAddress?.line1, o.shippingAddress?.area, o.shippingAddress?.district]
        .filter(Boolean)
        .join(', ');

      const row = [
        `"${o.number}"`,
        `"${formatDateTime(o.createdAt)}"`,
        `"${(o.customerName || '').replace(/"/g, '""')}"`,
        `"${(o.phone || o.shippingAddress?.phone || '').replace(/"/g, '""')}"`,
        `"${(o.shippingAddress?.district || '').replace(/"/g, '""')}"`,
        `"${address.replace(/"/g, '""')}"`,
        `"${o.items.reduce((s, i) => s + i.qty, 0)}"`,
        `"${itemsSummary.replace(/"/g, '""')}"`,
        `"${o.subtotal}"`,
        `"${o.shipping}"`,
        `"${o.discount}"`,
        `"${o.total}"`,
        `"${(o.paymentMethod || '').toUpperCase()}"`,
        `"${(o.paymentStatus || '').toUpperCase()}"`,
        `"${(o.status || '').toUpperCase()}"`,
        `"${(o.fulfillmentStatus || '').toUpperCase()}"`,
        `"${(o.courier || '').replace(/"/g, '""')}"`,
        `"${(o.tracking || '').replace(/"/g, '""')}"`,
      ];
      csvRows.push(row.join(','));
    }

    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute(
      'download',
      `orders_report_${tab}_${new Date().toISOString().slice(0, 10)}.csv`,
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success(`Exported ${exportRows.length} orders successfully!`);
  };

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="Orders"
        description={`${totalOrdersCount} orders · ${unfulfilledCount} awaiting fulfillment`}
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={fetchOrders}
              disabled={isLoading}
              className="cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} aria-hidden />
              Refresh
            </Button>
            <GuardedButton
              module="orders"
              action="export"
              variant="secondary"
              size="sm"
              onClick={handleExportOrders}
              disabled={isExporting}
              className="cursor-pointer"
            >
              {isExporting ? (
                <Loader2 className="h-4 w-4 mr-1 animate-spin" aria-hidden />
              ) : (
                <Download className="h-4 w-4 mr-1" aria-hidden />
              )}{' '}
              Export CSV
            </GuardedButton>
          </div>
        }
      />

      <div className="rounded-lg border border-line bg-surface overflow-hidden">
        <div className="px-4 pt-2">
          <Tabs
            value={tab}
            onChange={(t) => {
              const url = t === 'all' ? '/admin/orders' : `/admin/orders?tab=${t}`;
              router.push(url);
              setSelected([]);
            }}
            tabs={[
              { value: 'all', label: 'All', count: count('all') },
              { value: 'unfulfilled', label: 'Unfulfilled', count: count('unfulfilled') },
              { value: 'unpaid', label: 'Unpaid', count: count('unpaid') },
              { value: 'packed', label: 'Ready to ship', count: count('packed') },
              { value: 'shipped', label: 'In transit', count: count('shipped') },
              { value: 'preorder', label: 'Pre-order', count: count('preorder') },
              { value: 'returns', label: 'Returns', count: count('returns') },
              { value: 'closed', label: 'Closed', count: count('closed') },
            ]}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <div className="relative w-full sm:w-auto sm:min-w-[200px] flex-1">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by order #, customer, phone or email…"
              aria-label="Search orders"
              className="h-9 w-full rounded-md border border-line bg-canvas pl-8 pr-3 text-sm text-ink placeholder:text-ink-muted focus:border-clay focus:outline-none"
            />
          </div>
          <select
            aria-label="Payment method filter"
            value={method}
            onChange={(e) => setMethod(e.target.value as typeof method)}
            className="h-9 w-full sm:w-auto rounded-md border border-line bg-surface px-2.5 text-sm text-ink focus:outline-none"
          >
            <option value="all">All payment methods</option>
            <option value="cod">Cash on delivery (COD)</option>
          </select>
          <select
            aria-label="Channel filter"
            value={channel}
            onChange={(e) => setChannel(e.target.value as typeof channel)}
            className="h-9 w-full sm:w-auto rounded-md border border-line bg-surface px-2.5 text-sm text-ink focus:outline-none"
          >
            <option value="all">All channels</option>
            <option value="online">Online store</option>
            <option value="manual">Manual / POS</option>
          </select>
        </div>

        {isLoading && liveOrders.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <Loader2 className="h-8 w-8 animate-spin text-clay mb-2" />
            <p className="text-sm text-ink-muted">Loading orders from store backend...</p>
          </div>
        ) : (
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(o) => o.id}
            onRowClick={(o) => router.push(`/admin/orders/${o.id}`)}
            selectable
            selected={selected}
            onSelectedChange={setSelected}
            empty={
              <EmptyState
                icon={ShoppingCart}
                title="No orders found"
                description="Try adjusting your filters or search term."
              />
            }
            mobileCard={(o) => (
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-medium text-ink">{o.number}</span>
                  <span className="tabular-nums font-semibold text-ink">{formatBDT(o.total)}</span>
                </div>
                <p className="mt-0.5 text-xs text-ink-muted">
                  {o.customerName} · {o.shippingAddress?.district || o.shippingAddress?.area}
                </p>
                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <PaymentMark method={o.paymentMethod} />
                    <Badge tone={orderStatusMeta[o.status]?.tone || 'neutral'}>
                      {orderStatusMeta[o.status]?.label || o.status}
                    </Badge>
                  </div>
                  <span className="text-xs font-medium text-clay hover:underline inline-flex items-center gap-0.5">
                    Details <ChevronRight className="h-3 w-3" />
                  </span>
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
            itemLabel="orders"
            onPageChange={(p) => {
              setSelected([]);
              setPage(p);
            }}
          />
        )}
      </div>

      <BulkBar count={selected.length} onClear={() => setSelected([])}>
        <button
          disabled={isBulkUpdating}
          onClick={() => bulkStatus('processing', 'Bulk processing')}
          className="cursor-pointer hover:underline disabled:opacity-50"
        >
          Mark as processing
        </button>
        <button
          disabled={isBulkUpdating}
          onClick={() => bulkStatus('packed', 'Bulk packed')}
          className="cursor-pointer hover:underline disabled:opacity-50"
        >
          Mark as packed
        </button>
        <button
          disabled={isBulkUpdating}
          onClick={() => bulkStatus('shipped', 'Bulk shipped')}
          className="cursor-pointer hover:underline disabled:opacity-50"
        >
          Mark as shipped
        </button>
      </BulkBar>
    </div>
  );
}

export default function AdminOrdersPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-ink-muted">Loading orders...</div>}>
      <OrdersContent />
    </Suspense>
  );
}

