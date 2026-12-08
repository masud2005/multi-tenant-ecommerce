'use client';

import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

export interface ConfirmDeleteDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  /** Kind of record being deleted, e.g. "category", "brand". */
  entityLabel: string;
  /** Display name of the record being deleted. */
  entityName?: string;
  loading?: boolean;
  /** Extra consequences shown as a bullet list below the warning. */
  consequences?: React.ReactNode[];
  confirmLabel?: string;
}

/**
 * Centered, irreversible-action confirmation dialog.
 * Always opens from the middle of the viewport (zoom-in from center) on every screen size.
 */
export function ConfirmDeleteDialog({
  open,
  onClose,
  onConfirm,
  entityLabel,
  entityName,
  loading = false,
  consequences = [],
  confirmLabel,
}: ConfirmDeleteDialogProps) {
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    document.addEventListener('keydown', onKey);

    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    // Focus the safe action by default
    const t = window.setTimeout(
      () => dialogRef.current?.querySelector<HTMLButtonElement>('[data-autofocus]')?.focus(),
      0
    );

    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = originalOverflow;
      window.clearTimeout(t);
    };
  }, [open, loading, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const handleClose = () => {
    if (!loading) onClose();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-ink/50 backdrop-blur-[3px] animate-in fade-in duration-200"
        onClick={handleClose}
        aria-hidden="true"
      />

      {/* Dialog */}
      <div
        ref={dialogRef}
        className="relative z-10 w-full max-w-md origin-center overflow-hidden rounded-xl border border-line bg-surface shadow-pop animate-in fade-in zoom-in-95 duration-200">
        <button
          type="button"
          onClick={handleClose}
          disabled={loading}
          className="absolute right-3 top-3 rounded-md p-1.5 text-ink-muted transition-colors hover:bg-subtle hover:text-ink disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="px-6 pt-6 pb-5">
          <div className="flex flex-col items-center text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-danger/10 ring-8 ring-danger/5">
              <Trash2 className="h-5 w-5 text-danger" />
            </div>

            <h2 id={titleId} className="mt-4 text-base font-semibold text-ink">
              Delete {entityLabel} permanently?
            </h2>

            <p id={descId} className="mt-2 text-sm text-ink-muted">
              You are about to permanently delete{' '}
              {entityName ? (
                <strong className="font-semibold text-ink break-words">
                  &ldquo;{entityName}&rdquo;
                </strong>
              ) : (
                <>this {entityLabel}</>
              )}
              .
            </p>
          </div>

          <div className="mt-5 flex items-start gap-2.5 rounded-lg border border-danger/25 bg-danger/5 p-3 text-left">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
            <div className="text-xs text-ink">
              <p className="font-semibold text-danger">This action cannot be undone.</p>
              <p className="mt-0.5 text-ink-soft">
                The {entityLabel} will be removed from the database and cannot be restored.
              </p>
              {consequences.length > 0 && (
                <ul className="mt-2 list-disc space-y-1 pl-4 text-ink-soft">
                  {consequences.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>

        <footer className="flex flex-col-reverse gap-2 border-t border-line bg-canvas/60 px-6 py-3 sm:flex-row sm:justify-end">
          <Button
            data-autofocus
            variant="secondary"
            onClick={handleClose}
            disabled={loading}
            className="w-full sm:w-auto"
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => void onConfirm()}
            loading={loading}
            className="w-full sm:w-auto"
          >
            {!loading && <Trash2 className="h-4 w-4" />}
            {confirmLabel ?? `Delete permanently`}
          </Button>
        </footer>
      </div>
    </div>,
    document.body
  );
}

export default ConfirmDeleteDialog;
