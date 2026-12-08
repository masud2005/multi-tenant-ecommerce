'use client';

import React, { useState, useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { PackageIcon, Loader2Icon } from 'lucide-react';
import { useStore } from '@/contexts/StoreContext';
import { AccountHeader } from '@/components/account/AccountHeader';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/EmptyState';
import {
  OrderCard,
  OrderFilterTabs,
  type OrderFilter,
} from '@/components/store/account/orders';
import { Pagination } from '@/components/ui/Pagination';
import { orderService } from '@/services/order-service';
import type { Order } from '@/types/commerce';
import type { PaginatedMeta } from '@/types';

const PAGE_SIZE = 10;

export default function AccountOrdersPage() {
  const { user, addToCart, setMiniCartOpen } = useStore();
  const [filter, setFilter] = useState<OrderFilter>('all');
  const [page, setPage] = useState(1);

  // A new tab starts from page 1 (reset during render: no stale request)
  const [prevFilter, setPrevFilter] = useState(filter);
  if (prevFilter !== filter) {
    setPrevFilter(filter);
    setPage(1);
  }

  // One server page of this customer's orders, filtered by tab on the server
  const [list, setList] = useState<Order[]>([]);
  const [meta, setMeta] = useState<PaginatedMeta | null>(null);
  const [counts, setCounts] = useState<Record<OrderFilter, number> | null>(null);
  const [isOrdersLoading, setIsOrdersLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const requestId = useRef(0);

  useEffect(() => {
    if (!user?.id) return;
    const id = ++requestId.current;
    setIsOrdersLoading(true);
    orderService
      .getCustomerOrdersPage({ page, limit: PAGE_SIZE, group: filter })
      .then((res) => {
        if (id !== requestId.current) return;
        if (res.items.length === 0 && page > 1 && res.meta.totalPages < page) {
          setPage(Math.max(1, res.meta.totalPages));
          return;
        }
        setList(res.items);
        setMeta(res.meta);
        setCounts(res.counts);
        setLoadError(false);
        setIsOrdersLoading(false);
      })
      .catch(() => {
        if (id !== requestId.current) return;
        setLoadError(true);
        setIsOrdersLoading(false);
      });
  }, [user?.id, page, filter, reloadTick]);

  const mine = list;
  const totalOrders = counts?.all ?? 0;

  // Reorder items by adding them back to cart
  const handleReorder = (id: string) => {
    const o = mine.find((x) => x.id === id);
    if (!o) return;
    o.items.forEach((i) => addToCart(i.productId, i.variantId, i.qty));
    toast.success('Items added to your bag');
    setMiniCartOpen(true);
  };

  return (
    <div>
      <AccountHeader
        title="Orders"
        description={
          totalOrders === 0
            ? 'Track and manage your purchases.'
            : `${totalOrders} order${totalOrders === 1 ? '' : 's'} placed`
        }
      />

      <OrderFilterTabs
        value={filter}
        onChange={setFilter}
        counts={{
          all: counts?.all ?? 0,
          active: counts?.active ?? 0,
          delivered: counts?.delivered,
          returns: counts?.returns,
          cancelled: counts?.cancelled,
        }}
      />

      {isOrdersLoading && mine.length === 0 ? (
        <div className="flex justify-center py-16">
          <div className="flex flex-col items-center gap-3">
            <Loader2Icon className="h-8 w-8 animate-spin text-clay" />
            <p className="text-sm text-ink-muted">Loading your orders...</p>
          </div>
        </div>
      ) : loadError ? (
        <EmptyState
          icon={PackageIcon}
          title="Orders could not be loaded"
          description="Please check your connection and try again."
          action={<Button onClick={() => setReloadTick((t) => t + 1)}>Try again</Button>}
        />
      ) : list.length === 0 ? (
        <EmptyState
          icon={PackageIcon}
          title="No orders here"
          description="Orders in this category will show up here."
          action={<Button href="/shop">Shop now</Button>}
        />
      ) : (
        <ul className="mt-6 space-y-4">
          {list.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              onReorder={handleReorder}
            />
          ))}
        </ul>
      )}

      {meta && meta.totalPages > 1 && !loadError && (
        <Pagination
          currentPage={page}
          totalPages={meta.totalPages}
          totalItems={meta.total}
          pageSize={meta.limit}
          itemLabel="orders"
          onPageChange={(p) => {
            setPage(p);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      )}
    </div>
  );
}
