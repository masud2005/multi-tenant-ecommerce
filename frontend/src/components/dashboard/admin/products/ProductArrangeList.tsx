'use client';

import React from 'react';
import { Info, Package } from 'lucide-react';
import { SortableList, SortableItem } from '@/components/dashboard/shared/SortableList';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { formatBDT } from '@/utils/format';
import { productPrice } from '@/utils/pricing';
import type { Product } from '@/types';

const statusTone = { published: 'success', draft: 'neutral', archived: 'warning' } as const;

interface ProductArrangeListProps {
  products: Product[];
  /** True when tabs / search / filters hide part of the catalog. */
  isFiltered: boolean;
  isSaving: boolean;
  onReorder: (orderedIds: string[]) => void;
}

/**
 * Drag & drop view of the products table. The saved order is the default
 * order on the storefront (shop, category, collection and brand pages).
 */
export function ProductArrangeList({
  products,
  isFiltered,
  isSaving,
  onReorder,
}: ProductArrangeListProps) {
  if (products.length === 0) {
    return (
      <EmptyState
        icon={Package}
        title="No products to arrange"
        description="Adjust the filters to see products."
      />
    );
  }

  return (
    <div>
      <div className="flex items-start gap-2 border-b border-line bg-canvas/60 px-4 py-2.5 text-xs text-ink-soft">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden />
        <p>
          Drag products by the handle to set the order customers see in your store. Changes save
          automatically.
          {isFiltered &&
            ' A filter is active: only the products shown are rearranged among themselves; the rest keep their place.'}
          {isSaving && <span className="ml-1 font-medium text-ink">Saving…</span>}
        </p>
      </div>

      <ol className="divide-y divide-line">
        <SortableList ids={products.map((p) => p.id)} onReorder={onReorder}>
          {products.map((p, index) => (
            <SortableItem key={p.id} id={p.id} label={p.title}>
              {({ handle }) => (
                <div className="flex items-center gap-3 bg-surface px-3 py-2.5 sm:px-4">
                  {handle}
                  <span className="w-7 shrink-0 text-right text-xs tabular-nums text-ink-muted">
                    {index + 1}
                  </span>
                  {p.images?.[0] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={p.images[0]}
                      alt=""
                      className="h-11 w-9 shrink-0 rounded object-cover"
                    />
                  ) : (
                    <span className="h-11 w-9 shrink-0 rounded bg-subtle" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink">{p.title}</p>
                    <p className="truncate text-xs text-ink-muted">
                      {[p.category, p.brand].filter(Boolean).join(' · ') || '—'}
                    </p>
                  </div>
                  <span className="hidden text-sm tabular-nums text-ink-soft sm:block">
                    {formatBDT(productPrice(p))}
                  </span>
                  <Badge tone={statusTone[p.status] || 'neutral'}>{p.status}</Badge>
                </div>
              )}
            </SortableItem>
          ))}
        </SortableList>
      </ol>
    </div>
  );
}
