'use client';


import { asApiError } from '@/lib/api-error';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Download, Loader2, RefreshCw, Search } from 'lucide-react';
import {
  orderService,
  type OwnerPaymentQueryParams,
  type OwnerPaymentsMeta,
  type PaymentRecord,
} from '@/services/order-service';
import { PageHeader } from '@/components/dashboard/shared/PageHeader';
import { Panel } from '@/components/dashboard/shared/Panel';
import { DataTable, type Column } from '@/components/dashboard/shared/DataTable';
import { GuardedButton } from '@/components/dashboard/shared/GuardedButton';
import { ModuleGate } from '@/components/dashboard/shared/ModuleGate';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/Badge';
import { PaymentMark } from '@/components/ui/PaymentMark';
import { EmptyState } from '@/components/ui/EmptyState';
import { Pagination } from '@/components/ui/Pagination';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { paymentMethodLabel, paymentStatusMeta } from '@/utils/status';
import { formatBDT, formatDateTime } from '@/utils/format';
import type { PaymentMethod, PaymentStatus } from '@/types/commerce';

const MANUAL_METHODS: PaymentMethod[] = ['bkash', 'nagad', 'cod'];
const PAGE_SIZE = 25;
const EXPORT_PAGE_SIZE = 100;

const STATUS_OPTIONS: { value: 'all' | PaymentStatus; label: string }[] = [
  { value: 'all', label: 'All statuses' },
  { value: 'paid', label: 'Paid' },
  { value: 'pending', label: 'Pending' },
  { value: 'failed', label: 'Failed' },
  { value: 'refunded', label: 'Refunded' },
];

function buildPaymentsCsv(txns: PaymentRecord[]) {
  const headers = [
    'Date',
    'Order',
    'Customer',
    'Method',
    'Reference',
    'Amount',
    'Status',
  ];
  const rows = [headers.join(',')];
  for (const t of txns) {
    rows.push(
      [
        `"${formatDateTime(t.at)}"`,
        `"${t.orderNumber}"`,
        `"${t.customer.replace(/"/g, '""')}"`,
        `"${paymentMethodLabel[t.method] || t.method}"`,
        `"${String(t.ref).replace(/"/g, '""')}"`,
        `"${t.amount}"`,
        `"${t.status}"`,
      ].join(','),
    );
  }
  return rows.join('\n');
}

export default function PaymentsPage() {
  const [rows, setRows] = useState<PaymentRecord[]>([]);
  const [meta, setMeta] = useState<OwnerPaymentsMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [method, setMethod] = useState<'all' | PaymentMethod>('all');
  const [status, setStatus] = useState<'all' | PaymentStatus>('all');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const search = useDebouncedValue(q.trim(), 350);

  // Filters are applied on the server; this is the query for the current view
  const listQuery = useMemo<OwnerPaymentQueryParams>(
    () => ({
      search: search || undefined,
      method,
      status,
    }),
    [search, method, status],
  );

  // Any filter change starts again from page 1 (reset during render: no extra request)
  const [prevQuery, setPrevQuery] = useState(listQuery);
  if (prevQuery !== listQuery) {
    setPrevQuery(listQuery);
    setPage(1);
  }

  const requestId = useRef(0);
  const fetchPayments = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    try {
      const res = await orderService.getOwnerPayments({
        ...listQuery,
        page,
        limit: PAGE_SIZE,
      });
      if (id !== requestId.current) return; // a newer request is in flight
      // Page beyond the end (e.g. after records changed): step back
      if (res.items.length === 0 && page > 1 && res.meta.totalPages < page) {
        setPage(Math.max(1, res.meta.totalPages));
        return;
      }
      setRows(res.items);
      setMeta(res.meta);
    } catch (err: unknown) {
      if (id !== requestId.current) return;
      setRows([]);
      toast.error(asApiError(err).message || 'Could not load payment records');
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [listQuery, page]);

  useEffect(() => {
    fetchPayments();
  }, [fetchPayments]);

  const summary = MANUAL_METHODS.map((g) => {
    const s = meta?.summary.find((x) => x.method === g);
    return {
      g,
      volume: s?.volume ?? 0,
      count: s?.paidCount ?? 0,
      pendingCount: s?.pendingCount ?? 0,
      pendingCod: s?.pendingAmount ?? 0,
    };
  });

  const methodCount = (g: 'all' | PaymentMethod) => meta?.counts[g] ?? 0;
  const total = meta?.total ?? 0;

  const columns: Column<PaymentRecord>[] = [
    {
      key: 'at',
      header: 'Date',
      render: (t) => (
        <span className="text-ink-muted">{formatDateTime(t.at)}</span>
      ),
    },
    {
      key: 'order',
      header: 'Order',
      render: (t) => (
        <Link
          href={`/admin/orders/${t.orderId}`}
          className="font-medium text-ink hover:underline"
        >
          {t.orderNumber}
        </Link>
      ),
    },
    {
      key: 'cust',
      header: 'Customer',
      render: (t) => <span className="text-ink">{t.customer}</span>,
      hideOnMobile: true,
    },
    {
      key: 'method',
      header: 'Method',
      render: (t) => (
        <span className="flex items-center gap-2">
          <PaymentMark method={t.method} />
          <span className="text-ink">{paymentMethodLabel[t.method]}</span>
        </span>
      ),
    },
    {
      key: 'ref',
      header: 'Reference / TrxID',
      render: (t) => (
        <span className="font-mono text-xs text-ink-muted">{t.ref}</span>
      ),
      hideOnMobile: true,
    },
    {
      key: 'amt',
      header: 'Amount',
      align: 'right',
      render: (t) => (
        <span
          className={
            t.amount < 0
              ? 'text-danger font-medium tabular-nums'
              : 'font-medium text-ink tabular-nums'
          }
        >
          {formatBDT(t.amount)}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (t) => (
        <Badge tone={paymentStatusMeta[t.status]?.tone || 'neutral'}>
          {paymentStatusMeta[t.status]?.label || t.status}
        </Badge>
      ),
    },
  ];

  // Export every record matching the current filters (walks all pages)
  const handleExport = async () => {
    if (total === 0) {
      toast.error('No payment records to export');
      return;
    }
    setExporting(true);
    try {
      const all: PaymentRecord[] = [];
      let p = 1;
      let totalPages = 1;
      while (p <= totalPages) {
        const res = await orderService.getOwnerPayments({
          ...listQuery,
          page: p,
          limit: EXPORT_PAGE_SIZE,
        });
        all.push(...res.items);
        totalPages = Math.max(1, res.meta.totalPages);
        if (res.items.length === 0) break;
        p += 1;
        if (p > 500) break;
      }
      if (all.length === 0) {
        toast.error('No payment records to export');
        return;
      }
      const csv = buildPaymentsCsv(all);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `payments_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      toast.success(`Downloaded ${all.length} payment records`);
    } catch (err: unknown) {
      toast.error(asApiError(err).message || 'Could not export payment records');
    } finally {
      setExporting(false);
    }
  };

  return (
    <ModuleGate module="payments">
      <div className="w-full space-y-6">
        <PageHeader
          title="Payments"
          description="COD collections and manual bKash / Nagad payments from your store orders. No payment gateway."
          actions={
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={fetchPayments}
                disabled={loading}
              >
                <RefreshCw
                  className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
                  aria-hidden
                />
                Refresh
              </Button>
              <GuardedButton
                module="payments"
                action="export"
                variant="secondary"
                size="sm"
                onClick={handleExport}
                disabled={loading || exporting || total === 0}
              >
                {exporting ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Download className="h-4 w-4" aria-hidden />
                )}{' '}
                Export CSV
              </GuardedButton>
            </>
          }
        />

        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          {summary.map((s) => (
            <div
              key={s.g}
              className="rounded-lg border border-line bg-surface p-3.5"
            >
              <div className="flex items-center justify-between">
                <PaymentMark method={s.g} />
                <span className="text-xs text-ink-muted">{s.count} paid</span>
              </div>
              <p className="mt-2 text-base font-semibold text-ink tabular-nums">
                {formatBDT(s.volume)}
              </p>
              <p className="text-xs text-ink-muted">
                {s.g === 'cod'
                  ? `${formatBDT(s.pendingCod)} still with courier / pending`
                  : `${s.pendingCount} awaiting review`}
              </p>
            </div>
          ))}
        </div>

        <Panel flush>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 sm:px-5 py-3">
            <div className="flex flex-wrap gap-1">
              {(['all', ...MANUAL_METHODS] as ('all' | PaymentMethod)[]).map(
                (g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setMethod(g)}
                    className={`rounded-md px-2.5 py-1 text-xs cursor-pointer capitalize transition-colors ${
                      method === g
                        ? 'bg-ink text-canvas font-medium'
                        : 'text-ink-soft hover:bg-subtle'
                    }`}
                  >
                    {g === 'all' ? 'All methods' : paymentMethodLabel[g]}
                    {meta && (
                      <span className="ml-1 tabular-nums opacity-70">
                        {methodCount(g)}
                      </span>
                    )}
                  </button>
                ),
              )}
            </div>
            <span className="text-xs text-ink-muted tabular-nums">
              {loading && !meta ? 'Loading…' : `${total} records`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 sm:px-5 py-3">
            <div className="relative w-full sm:w-auto sm:min-w-[220px] flex-1">
              <Search
                className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                aria-hidden
              />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search by order #, customer, phone or TrxID…"
                aria-label="Search payments"
                className="h-9 w-full rounded-md border border-line bg-canvas pl-8 pr-3 text-sm text-ink placeholder:text-ink-muted focus:border-clay focus:outline-none"
              />
            </div>
            <select
              aria-label="Payment status filter"
              value={status}
              onChange={(e) => setStatus(e.target.value as typeof status)}
              className="h-9 w-full sm:w-auto rounded-md border border-line bg-surface px-2.5 text-sm text-ink focus:outline-none"
            >
              {STATUS_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          {loading && rows.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-16 text-ink-muted">
              <Loader2 className="h-5 w-5 animate-spin text-clay" />
              <span className="text-xs">Loading payments from database…</span>
            </div>
          ) : rows.length === 0 ? (
            <div className="py-10">
              <EmptyState
                title="No payment records"
                description={
                  search || method !== 'all' || status !== 'all'
                    ? 'Try adjusting your filters or search term.'
                    : 'COD and manual bKash/Nagad transactions from orders will appear here.'
                }
              />
            </div>
          ) : (
            <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} />
          )}

          {meta && meta.totalPages > 1 && (
            <Pagination
              className="border-t border-line px-4 pt-3 pb-3"
              currentPage={page}
              totalPages={meta.totalPages}
              totalItems={meta.total}
              pageSize={meta.limit}
              itemLabel="records"
              onPageChange={setPage}
            />
          )}
        </Panel>
      </div>
    </ModuleGate>
  );
}
