/**
 * Apply a drag & drop result to the full list.
 *
 * `orderedIds` is the new order of the items the user could see. When the
 * visible list is filtered, only those items are rearranged, inside the slots
 * they already occupy; every other item keeps its place. This mirrors the
 * backend reorder logic exactly, so the optimistic UI matches what is saved.
 */
export function applySubsetOrder<T>(
  full: T[],
  orderedIds: string[],
  getId: (item: T) => string
): T[] {
  const byId = new Map(full.map((item) => [getId(item), item]));
  const moving = new Set(orderedIds);
  const queue = orderedIds.filter((id) => byId.has(id));

  let cursor = 0;
  return full.map((item) =>
    moving.has(getId(item)) ? byId.get(queue[cursor++]) ?? item : item
  );
}

/** Move one id from one index to another (the result of a single drag). */
export function moveId(ids: string[], activeId: string, overId: string): string[] {
  const from = ids.indexOf(activeId);
  const to = ids.indexOf(overId);
  if (from === -1 || to === -1 || from === to) return ids;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, activeId);
  return next;
}
