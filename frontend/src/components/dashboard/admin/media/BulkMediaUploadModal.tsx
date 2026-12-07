'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/button';
import { mediaService } from '@/services/media-service';
import { asApiError } from '@/lib/api-error';
import { cn } from '@/utils/cn';

const MAX_BYTES = 15 * 1024 * 1024;
const BATCH_SIZE = 3;
const ALLOWED_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
]);

type ItemStatus = 'ready' | 'uploading' | 'done' | 'error';

interface QueueItem {
  id: string;
  file: File;
  previewUrl: string;
  status: ItemStatus;
  error?: string;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function validateFile(file: File): string | undefined {
  if (!ALLOWED_TYPES.has(file.type)) {
    return 'Unsupported format (use PNG, JPG, WebP, AVIF, GIF)';
  }
  if (file.size > MAX_BYTES) {
    return 'Exceeds 15MB limit';
  }
  return undefined;
}

interface BulkMediaUploadModalProps {
  open: boolean;
  onClose: () => void;
  onUploaded: () => void;
}

export function BulkMediaUploadModal({
  open,
  onClose,
  onUploaded,
}: BulkMediaUploadModalProps) {
  const [items, setItems] = useState<QueueItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState({ completed: 0, total: 0 });
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemsRef = useRef<QueueItem[]>([]);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      itemsRef.current.forEach((it) => URL.revokeObjectURL(it.previewUrl));
    };
  }, []);

  const clearQueue = useCallback(() => {
    setItems((prev) => {
      prev.forEach((it) => URL.revokeObjectURL(it.previewUrl));
      return [];
    });
    setProgress({ completed: 0, total: 0 });
  }, []);

  const handleClose = useCallback(() => {
    if (isUploading) return;
    clearQueue();
    onClose();
  }, [isUploading, clearQueue, onClose]);

  const addFiles = useCallback((fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const mapped: QueueItem[] = incoming.map((file, idx) => {
      const error = validateFile(file);
      return {
        id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        status: error ? 'error' : 'ready',
        error,
      };
    });

    setItems((prev) => [...prev, ...mapped]);
  }, []);

  const removeItem = (id: string) => {
    if (isUploading) return;
    setItems((prev) => {
      const target = prev.find((it) => it.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((it) => it.id !== id);
    });
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (isUploading) return;
    if (e.dataTransfer.files?.length) {
      addFiles(e.dataTransfer.files);
    }
  };

  const readyItems = items.filter((it) => it.status === 'ready');
  const doneCount = items.filter((it) => it.status === 'done').length;
  const errorCount = items.filter((it) => it.status === 'error').length;

  const handleUploadAll = async () => {
    const targets = items.filter((it) => it.status === 'ready');
    if (targets.length === 0) return;

    setIsUploading(true);
    setProgress({ completed: 0, total: targets.length });

    let totalUploaded = 0;
    let totalFailed = 0;

    try {
      for (let i = 0; i < targets.length; i += BATCH_SIZE) {
        const batch = targets.slice(i, i + BATCH_SIZE);
        const batchIds = new Set(batch.map((b) => b.id));

        setItems((prev) =>
          prev.map((it) =>
            batchIds.has(it.id) ? { ...it, status: 'uploading', error: undefined } : it,
          ),
        );

        try {
          const res = await mediaService.uploadFilesBulk(batch.map((b) => b.file));
          const result = res?.data;
          const failedList = result?.failed ?? [];
          const failedByName = new Map<string, string[]>();
          for (const f of failedList) {
            const arr = failedByName.get(f.name) ?? [];
            arr.push(f.reason);
            failedByName.set(f.name, arr);
          }

          setItems((prev) =>
            prev.map((it) => {
              if (!batchIds.has(it.id)) return it;
              const reasons = failedByName.get(it.file.name);
              if (reasons && reasons.length > 0) {
                const reason = reasons.shift();
                return { ...it, status: 'error', error: reason || 'Upload failed' };
              }
              return { ...it, status: 'done', error: undefined };
            }),
          );

          totalUploaded += result?.uploadedCount ?? Math.max(0, batch.length - failedList.length);
          totalFailed += result?.failedCount ?? failedList.length;
        } catch (err: unknown) {
          const msg =
            asApiError(err).response?.data?.message ||
            asApiError(err).message ||
            'Upload failed';
          setItems((prev) =>
            prev.map((it) =>
              batchIds.has(it.id) ? { ...it, status: 'error', error: msg } : it,
            ),
          );
          totalFailed += batch.length;
        }

        setProgress({
          completed: Math.min(targets.length, i + batch.length),
          total: targets.length,
        });
      }

      if (totalUploaded > 0) {
        onUploaded();
      }

      if (totalUploaded > 0 && totalFailed === 0 && errorCount === 0) {
        toast.success(
          `${totalUploaded} image${totalUploaded > 1 ? 's' : ''} uploaded to media library`,
        );
        clearQueue();
        onClose();
      } else if (totalUploaded > 0) {
        toast.warning(`${totalUploaded} uploaded, ${totalFailed + errorCount} failed`);
      } else {
        toast.error('No images were uploaded. Check the errors below.');
      }
    } finally {
      setIsUploading(false);
    }
  };

  const progressPercent =
    progress.total > 0 ? Math.round((progress.completed / progress.total) * 100) : 0;

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Upload media assets"
      description="Select or drag & drop multiple images to upload them together."
      size="lg"
    >
      <div className="space-y-4 py-1">
        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!isUploading) setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => !isUploading && inputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !isUploading) {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          className={cn(
            'flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-8 text-center transition-colors cursor-pointer',
            isDragging
              ? 'border-clay bg-clay/5'
              : 'border-line bg-surface hover:border-ink/40',
            isUploading && 'pointer-events-none opacity-60',
          )}
        >
          <UploadCloud className="h-9 w-9 text-ink-muted mb-2" aria-hidden />
          <p className="text-sm font-medium text-ink">
            Drop images here, or <span className="text-clay underline">browse files</span>
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            PNG, JPG, WebP, AVIF, GIF · Max 15MB per image · Select multiple files at once
          </p>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,image/avif,image/gif"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                addFiles(e.target.files);
                e.target.value = '';
              }
            }}
          />
        </div>

        {/* Upload progress */}
        {isUploading && progress.total > 0 && (
          <div className="space-y-1.5 rounded-md border border-line bg-surface p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-medium text-ink">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-clay" />
                Uploading {progress.completed} of {progress.total} images...
              </span>
              <span className="tabular-nums text-ink-muted">{progressPercent}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-subtle">
              <div
                className="h-full rounded-full bg-ink transition-all duration-300"
                style={{ width: `${Math.max(4, progressPercent)}%` }}
              />
            </div>
          </div>
        )}

        {/* Selected files queue */}
        {items.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-ink-muted">
              <span>
                {items.length} file{items.length > 1 ? 's' : ''} selected
                {doneCount > 0 ? ` · ${doneCount} uploaded` : ''}
                {errorCount > 0 ? ` · ${errorCount} invalid/failed` : ''}
              </span>
              {!isUploading && (
                <button
                  type="button"
                  onClick={clearQueue}
                  className="inline-flex items-center gap-1 text-xs text-ink-muted hover:text-danger cursor-pointer"
                >
                  <Trash2 className="h-3 w-3" /> Clear all
                </button>
              )}
            </div>

            <ul className="max-h-64 space-y-2 overflow-y-auto pr-1">
              {items.map((item) => (
                <li
                  key={item.id}
                  className={cn(
                    'flex items-center gap-3 rounded-md border px-2.5 py-2 text-xs',
                    item.status === 'error'
                      ? 'border-danger/40 bg-danger-soft/40'
                      : item.status === 'done'
                        ? 'border-emerald-500/30 bg-emerald-500/5'
                        : 'border-line bg-surface',
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.previewUrl}
                    alt={item.file.name}
                    className="h-10 w-10 shrink-0 rounded border border-line object-cover bg-canvas"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-ink">{item.file.name}</p>
                    <p className="text-[11px] text-ink-muted">
                      {formatBytes(item.file.size)}
                      {item.error ? (
                        <span className="ml-2 text-danger">{item.error}</span>
                      ) : null}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.status === 'uploading' && (
                      <Loader2 className="h-4 w-4 animate-spin text-clay" aria-label="Uploading" />
                    )}
                    {item.status === 'done' && (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-label="Uploaded" />
                    )}
                    {item.status === 'error' && (
                      <AlertCircle className="h-4 w-4 text-danger" aria-label="Failed" />
                    )}
                    {!isUploading && item.status !== 'done' && (
                      <button
                        type="button"
                        onClick={() => removeItem(item.id)}
                        aria-label={`Remove ${item.file.name}`}
                        className="rounded p-1 text-ink-muted hover:bg-subtle hover:text-ink cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Footer actions */}
        <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
          <Button
            type="button"
            variant="ghost"
            onClick={handleClose}
            disabled={isUploading}
          >
            {doneCount > 0 && readyItems.length === 0 ? 'Done' : 'Cancel'}
          </Button>
          <Button
            type="button"
            onClick={handleUploadAll}
            disabled={isUploading || readyItems.length === 0}
            className="cursor-pointer"
          >
            {isUploading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin mr-1.5" />
                Uploading...
              </>
            ) : (
              <>
                <UploadCloud className="h-4 w-4 mr-1.5" />
                Upload {readyItems.length > 0 ? `${readyItems.length} Image${readyItems.length > 1 ? 's' : ''}` : 'Images'}
              </>
            )}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
