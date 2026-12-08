'use client';

import { useCallback, useRef, useState } from 'react';
import { toast } from 'sonner';
import { asApiError } from '@/lib/api-error';

/**
 * Saves drag & drop orders one at a time, in the order they happened.
 *
 * Quick successive drags must not race each other on the server, otherwise
 * an older order could be written last. Each save waits for the previous one.
 * On failure the caller's `onError` (usually a refetch) restores the truth
 * from the server.
 */
export function useReorderSaver(options: {
  save: (ids: string[]) => Promise<unknown>;
  onError?: () => void;
  label: string;
}) {
  const { save, onError, label } = options;
  const chain = useRef<Promise<void>>(Promise.resolve());
  const pending = useRef(0);
  const [isSaving, setIsSaving] = useState(false);

  const enqueue = useCallback(
    (ids: string[]) => {
      pending.current += 1;
      setIsSaving(true);

      chain.current = chain.current.then(async () => {
        try {
          await save(ids);
          if (pending.current === 1) {
            toast.success(`${label} order saved`, { id: `reorder-${label}` });
          }
        } catch (error: unknown) {
          toast.error(asApiError(error).message || `Failed to save ${label.toLowerCase()} order`, {
            id: `reorder-${label}-error`,
          });
          onError?.();
        } finally {
          pending.current -= 1;
          if (pending.current === 0) setIsSaving(false);
        }
      });

      return chain.current;
    },
    [save, onError, label]
  );

  return { saveOrder: enqueue, isSaving };
}
