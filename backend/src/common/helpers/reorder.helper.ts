import { ConflictException } from '../exceptions/business.exception';

export interface OrderedRow {
  id: string;
  slug?: string | null;
  order: number;
}

/**
 * Canonical display ordering used everywhere a manually ordered list is read:
 * `order ASC, createdAt DESC, id ASC`. Keep reads and reorders on this exact
 * ordering so admin and storefront always agree.
 */
export const MANUAL_ORDER_BY = [
  { order: 'asc' as const },
  { createdAt: 'desc' as const },
  { id: 'asc' as const },
];

/**
 * Compute the `order` updates for a drag & drop reorder.
 *
 * @param scope     every row of the ordering scope (e.g. all brands of a tenant),
 *                  already sorted by MANUAL_ORDER_BY
 * @param requested ids or slugs in the new display order. May be a subset of the
 *                  scope (filtered / searched admin lists): those rows are permuted
 *                  inside the slots they currently occupy, everything else stays put.
 * @returns         only the rows whose `order` actually changes. The whole scope
 *                  is normalized to gap-free positions 0..n-1.
 */
export function computeReorder(
  scope: OrderedRow[],
  requested: string[],
  entityLabel: string,
): { id: string; order: number }[] {
  const byKey = new Map<string, OrderedRow>();
  for (const row of scope) {
    byKey.set(row.id, row);
    if (row.slug) byKey.set(row.slug, row);
  }

  const requestedIds: string[] = [];
  const seen = new Set<string>();
  for (const key of requested) {
    const row = byKey.get(key);
    if (!row) {
      throw new ConflictException(
        `Some ${entityLabel} could not be found or belong to a different group. Refresh the page and try again.`,
      );
    }
    if (seen.has(row.id)) {
      throw new ConflictException(
        `Duplicate ${entityLabel} in reorder request.`,
      );
    }
    seen.add(row.id);
    requestedIds.push(row.id);
  }

  // Put the requested rows, in their new order, into the slots they occupied
  const next = scope.map((row) => row.id);
  let cursor = 0;
  for (let i = 0; i < next.length; i++) {
    if (seen.has(next[i])) {
      next[i] = requestedIds[cursor++];
    }
  }

  const currentOrder = new Map(scope.map((row) => [row.id, row.order]));
  const updates: { id: string; order: number }[] = [];
  next.forEach((id, index) => {
    if (currentOrder.get(id) !== index) updates.push({ id, order: index });
  });
  return updates;
}
