'use client';


import { asApiError } from '@/lib/api-error';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { toast } from 'sonner';
import { Upload, AlertTriangle, Search, Loader2, RefreshCw, Trash2, Check, Image as ImageIcon, Plus } from 'lucide-react';
import { mediaService, type MediaAsset } from '@/services/media-service';
import { PageHeader } from '@/components/dashboard/shared/PageHeader';
import { GuardedButton } from '@/components/dashboard/shared/GuardedButton';
import { ModuleGate } from '@/components/dashboard/shared/ModuleGate';
import { Drawer } from '@/components/ui/Drawer';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/button';
import { BulkMediaUploadModal } from '@/components/dashboard/admin/media/BulkMediaUploadModal';
import { Pagination } from '@/components/ui/Pagination';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { cn } from '@/utils/cn';
import type { PaginatedMeta } from '@/types';

// 30 fills whole rows of the 2 / 3 / 5 column grid
const PAGE_SIZE = 30;

export default function AdminMediaPage() {
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'noalt' | 'unused'>('all');
  const [q, setQ] = useState('');
  const [alt, setAlt] = useState('');
  const [isSavingAlt, setIsSavingAlt] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  // Upload & delete modal state
  const [uploadOpen, setUploadOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmDeleteIds, setConfirmDeleteIds] = useState<string[] | null>(null);

  const [metrics, setMetrics] = useState({
    total: 0,
    noAltCount: 0,
    unusedCount: 0,
  });

  // Search, filter and pagination all happen on the server
  const [page, setPage] = useState(1);
  const [meta, setMeta] = useState<PaginatedMeta | null>(null);
  const search = useDebouncedValue(q.trim(), 350);
  const listQuery = useMemo(
    () => ({ filter, search: search || undefined }),
    [filter, search],
  );

  // Any filter change starts again from page 1 (reset during render: no extra request)
  const [prevQuery, setPrevQuery] = useState(listQuery);
  if (prevQuery !== listQuery) {
    setPrevQuery(listQuery);
    setPage(1);
    setSelectedIds([]);
  }

  // Fetch one page of media from backend
  const requestId = useRef(0);
  const fetchMedia = useCallback(async () => {
    const id = ++requestId.current;
    try {
      setIsLoading(true);
      const res = await mediaService.getMedia({
        filter: listQuery.filter !== 'all' ? listQuery.filter : undefined,
        search: listQuery.search,
        page,
        limit: PAGE_SIZE,
      });
      if (id !== requestId.current) return; // a newer request is in flight

      if (res?.data) {
        const pagination = res.data.pagination;
        // Page beyond the end (e.g. after deleting the last items): step back
        if (
          (res.data.assets || []).length === 0 &&
          page > 1 &&
          pagination &&
          pagination.totalPages < page
        ) {
          setPage(Math.max(1, pagination.totalPages));
          return;
        }
        setAssets(res.data.assets || []);
        if (pagination) {
          setMeta({
            total: pagination.total,
            page: pagination.page,
            limit: pagination.limit,
            totalPages: pagination.totalPages,
            hasNextPage: pagination.hasNextPage ?? pagination.page < pagination.totalPages,
            hasPreviousPage: pagination.hasPreviousPage ?? pagination.page > 1,
          });
        }
        if (res.data.metrics) {
          setMetrics(res.data.metrics);
        }
      }
    } catch (err: unknown) {
      if (id !== requestId.current) return;
      console.warn('Could not fetch media library:', err);
    } finally {
      if (id === requestId.current) setIsLoading(false);
    }
  }, [listQuery, page]);

  useEffect(() => {
    fetchMedia();
  }, [fetchMedia]);

  const active = assets.find((a) => a.id === activeId);

  // Save updated alt text
  const handleSaveAlt = async () => {
    if (!active) return;
    try {
      setIsSavingAlt(true);
      await mediaService.updateMedia(active.id, { alt });
      setAssets((prev) =>
        prev.map((a) => (a.id === active.id ? { ...a, alt } : a)),
      );
      toast.success('Alt text updated successfully');
      setActiveId(null);
      fetchMedia();
    } catch (err: unknown) {
      toast.error(asApiError(err).response?.data?.message || asApiError(err).message || 'Failed to save alt text');
    } finally {
      setIsSavingAlt(false);
    }
  };

  // Delete single or multiple media assets (from Cloudinary storage + database)
  const executeDelete = async (ids: string[]) => {
    if (ids.length === 0) return;
    try {
      setIsDeleting(true);
      if (ids.length === 1) {
        await mediaService.deleteMedia(ids[0]);
        setAssets((prev) => prev.filter((a) => a.id !== ids[0]));
        setSelectedIds((prev) => prev.filter((id) => id !== ids[0]));
        if (activeId === ids[0]) setActiveId(null);
        toast.success('Image permanently deleted from storage and library');
      } else {
        const res = await mediaService.deleteMediaBulk(ids);
        const deleted = res?.data?.deletedIds ?? [];
        const failedCount = res?.data?.failedCount ?? 0;
        const deletedSet = new Set(deleted);
        setAssets((prev) => prev.filter((a) => !deletedSet.has(a.id)));
        setSelectedIds((prev) => prev.filter((id) => !deletedSet.has(id)));
        if (activeId && deletedSet.has(activeId)) setActiveId(null);
        if (failedCount > 0) {
          toast.warning(`${deleted.length} deleted, ${failedCount} could not be deleted`);
        } else {
          toast.success(`${deleted.length} images permanently deleted from storage and library`);
        }
      }
      setConfirmDeleteIds(null);
      fetchMedia();
    } catch (err: unknown) {
      toast.error(
        asApiError(err).response?.data?.message ||
          asApiError(err).message ||
          'Failed to delete media asset',
      );
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDeleteMedia = () => {
    if (!active) return;
    if (active.usedIn > 0) {
      toast.error('Cannot delete: this media asset is referenced in catalog products');
      return;
    }
    setConfirmDeleteIds([active.id]);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const selectableAssets = assets.filter((a) => a.usedIn === 0);
  const allSelected =
    selectableAssets.length > 0 &&
    selectableAssets.every((a) => selectedIds.includes(a.id));

  const closeUploadModal = () => {
    setUploadOpen(false);
  };

  return (
    <ModuleGate module="media">
      <div className="w-full space-y-6">
        <PageHeader
          title="Media Library"
          description="Centralized cloud asset storage. Images are automatically organized, compressed, and linked across products."
          actions={
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={fetchMedia}
                disabled={isLoading}
                className="cursor-pointer"
              >
                <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} /> Refresh
              </Button>
              <GuardedButton
                module="media"
                action="create"
                size="sm"
                onClick={() => setUploadOpen(true)}
                className="cursor-pointer"
              >
                <Upload className="h-4 w-4 mr-1" aria-hidden /> Upload Media
              </GuardedButton>
            </div>
          }
        />

        <div className="mb-5 flex flex-col sm:flex-row sm:items-center sm:flex-wrap gap-3">
          <div className="relative w-full sm:w-auto sm:min-w-[200px] flex-1">
            <Search
              className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden
            />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search files by name or alt text…"
              aria-label="Search media"
              className="h-9 w-full rounded-md border border-line bg-surface pl-8 pr-3 text-sm text-ink placeholder:text-ink-muted focus:border-clay focus:outline-none"
            />
          </div>

          <div
            className="flex overflow-x-auto scrollbar-none rounded-md border border-line bg-surface p-0.5 text-xs w-full sm:w-auto"
            role="group"
            aria-label="Filter"
          >
            {[
              ['all', `All (${metrics.total})`],
              ['noalt', `Missing alt (${metrics.noAltCount})`],
              ['unused', `Unused (${metrics.unusedCount})`],
            ].map(([v, l]) => (
              <button
                key={v}
                type="button"
                onClick={() => setFilter(v as typeof filter)}
                aria-pressed={filter === v}
                className={cn(
                  'whitespace-nowrap rounded px-2.5 py-1 cursor-pointer transition-colors',
                  filter === v
                    ? 'bg-ink text-canvas font-medium'
                    : 'text-ink-muted hover:text-ink'
                )}
              >
                {l}
              </button>
            ))}
          </div>
        </div>

        {/* Bulk selection toolbar */}
        {selectedIds.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-2.5 text-xs">
            <div className="flex items-center gap-3">
              <span className="font-semibold text-ink">
                {selectedIds.length} image{selectedIds.length > 1 ? 's' : ''} selected
              </span>
              <button
                type="button"
                onClick={() =>
                  setSelectedIds(allSelected ? [] : selectableAssets.map((a) => a.id))
                }
                className="text-ink-muted hover:text-ink underline cursor-pointer"
              >
                {allSelected
                  ? 'Deselect all'
                  : `Select all unused on this page (${selectableAssets.length})`}
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="text-ink-muted hover:text-ink cursor-pointer"
              >
                Clear
              </button>
            </div>
            <GuardedButton
              module="media"
              action="delete"
              size="sm"
              variant="ghost"
              disabled={isDeleting}
              onClick={() => setConfirmDeleteIds(selectedIds)}
              className="text-danger hover:bg-danger/10 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5 mr-1.5" />
              Delete Selected ({selectedIds.length})
            </GuardedButton>
          </div>
        )}

        {/* Assets Grid */}
        {isLoading && assets.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <Loader2 className="h-8 w-8 animate-spin text-clay mb-2" />
            <p className="text-sm text-ink-muted">Loading media library from database...</p>
          </div>
        ) : assets.length === 0 ? (
          <div className="rounded-lg border border-line bg-surface py-16 text-center">
            <ImageIcon className="h-10 w-10 text-ink-muted mx-auto mb-3" />
            <p className="text-base font-medium text-ink">No media assets found</p>
            <p className="text-xs text-ink-muted mt-1 max-w-sm mx-auto">
              Add catalog photos, banners, and product variants to build your store media collection.
            </p>
            <Button
              size="sm"
              onClick={() => setUploadOpen(true)}
              className="mt-4 cursor-pointer"
            >
              <Plus className="h-4 w-4 mr-1" /> Add Your First Image
            </Button>
          </div>
        ) : (
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            {assets.map((a) => {
              const isSelected = selectedIds.includes(a.id);
              return (
                <li key={a.id} className="group relative">
                  <div
                    className={cn(
                      'relative overflow-hidden rounded-md border bg-surface transition-all',
                      isSelected ? 'border-clay ring-2 ring-clay/30' : 'border-line',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveId(a.id);
                        setAlt(a.alt || '');
                      }}
                      className="block w-full text-left cursor-pointer"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={a.url}
                        alt={a.alt || a.name}
                        className="aspect-square w-full object-cover transition-transform group-hover:scale-105"
                        onError={(e) => {
                          (e.target as HTMLImageElement).src = '/images/placeholder.svg';
                        }}
                      />
                    </button>

                    {/* Multi-select checkbox */}
                    {a.usedIn === 0 && (
                      <button
                        type="button"
                        aria-label={isSelected ? `Deselect ${a.name}` : `Select ${a.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelect(a.id);
                        }}
                        className={cn(
                          'absolute left-2 top-2 flex h-5 w-5 items-center justify-center rounded border transition-all cursor-pointer',
                          isSelected
                            ? 'border-clay bg-clay text-white opacity-100'
                            : 'border-white/80 bg-ink/50 text-white opacity-0 group-hover:opacity-100 focus:opacity-100',
                        )}
                      >
                        {isSelected && <Check className="h-3.5 w-3.5" />}
                      </button>
                    )}

                    {/* Quick delete button */}
                    {a.usedIn === 0 && (
                      <button
                        type="button"
                        aria-label={`Delete ${a.name}`}
                        title="Delete permanently"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteIds([a.id]);
                        }}
                        className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-md bg-ink/75 text-white opacity-0 transition-opacity hover:bg-danger group-hover:opacity-100 focus:opacity-100 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {!a.alt && (
                      <span className="pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-1 rounded bg-amber-500/90 text-white px-1.5 py-0.5 text-[11px] font-medium">
                        <AlertTriangle className="h-3 w-3" aria-hidden /> No alt
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveId(a.id);
                      setAlt(a.alt || '');
                    }}
                    className="block w-full text-left cursor-pointer"
                  >
                    <p className="mt-1.5 truncate text-sm font-medium text-ink group-hover:underline">
                      {a.name}
                    </p>
                    <p className="text-xs text-ink-muted">
                      {a.size} · {a.usedIn ? `Used in ${a.usedIn}` : 'Unused'}
                    </p>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {meta && meta.totalPages > 1 && (
          <Pagination
            className="border-t border-line px-4 pt-3 pb-3"
            currentPage={page}
            totalPages={meta.totalPages}
            totalItems={meta.total}
            pageSize={meta.limit}
            itemLabel="files"
            onPageChange={(p) => {
              setSelectedIds([]);
              setPage(p);
            }}
          />
        )}

        {/* Image Detail Drawer */}
        <Drawer
          open={!!active}
          onClose={() => setActiveId(null)}
          title={active?.name ?? ''}
          subtitle={
            active
              ? [active.dimensions || active.dims, active.size].filter(Boolean).join(' · ') ||
                undefined
              : undefined
          }
          footer={
            active && (
              <div className="flex justify-between gap-2 w-full">
                <GuardedButton
                  module="media"
                  action="delete"
                  variant="ghost"
                  disabled={active.usedIn > 0 || isDeleting}
                  onClick={handleDeleteMedia}
                  className="text-danger hover:bg-danger/10"
                >
                  {isDeleting ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Trash2 className="h-4 w-4 mr-1" />}
                  Delete
                </GuardedButton>
                <Button
                  onClick={handleSaveAlt}
                  disabled={isSavingAlt}
                >
                  {isSavingAlt ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
                  Save Alt Text
                </Button>
              </div>
            )
          }
        >
          {active && (
            <div className="space-y-4 px-5 py-5">
              <img
                src={active.url}
                alt={active.alt || active.name}
                className="w-full rounded-md object-contain max-h-72 border border-line bg-canvas"
              />
              <Input
                label="Alt text (SEO & Accessibility)"
                value={alt}
                onChange={(e) => setAlt(e.target.value)}
                placeholder="e.g. Crimson Jamdani saree with gold border"
                hint="Describe the image content accurately for screen readers and SEO"
              />
              <div className="rounded-md border border-line bg-surface p-3 text-xs space-y-1">
                <p className="text-ink font-medium">Media Information</p>
                <p className="text-ink-muted">Direct URL: <span className="font-mono text-ink text-[11px] break-all">{active.url}</span></p>
                <p className="text-ink-muted">References: <span className="font-medium text-ink">{active.usedIn} active products</span></p>
              </div>
              {active.usedIn > 0 && (
                <p className="text-xs text-amber-600">
                  This asset is currently in use by store catalog items. Unlink it from products before deletion.
                </p>
              )}
            </div>
          )}
        </Drawer>

        {/* Bulk / Single Media Upload Modal */}
        <BulkMediaUploadModal
          open={uploadOpen}
          onClose={closeUploadModal}
          onUploaded={fetchMedia}
        />

        {/* Delete Confirmation Modal */}
        <Modal
          open={Boolean(confirmDeleteIds && confirmDeleteIds.length > 0)}
          onClose={() => !isDeleting && setConfirmDeleteIds(null)}
          title={
            confirmDeleteIds && confirmDeleteIds.length > 1
              ? `Delete ${confirmDeleteIds.length} images?`
              : 'Delete media asset?'
          }
          description="This will permanently delete the image file from both Cloudinary storage and your Media Library. This action cannot be undone."
          footer={
            <>
              <Button
                type="button"
                variant="ghost"
                disabled={isDeleting}
                onClick={() => setConfirmDeleteIds(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={isDeleting}
                onClick={() => confirmDeleteIds && void executeDelete(confirmDeleteIds)}
                className="bg-danger text-white hover:bg-danger/90 cursor-pointer"
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin mr-1.5" />
                    Deleting...
                  </>
                ) : (
                  <>
                    <Trash2 className="h-4 w-4 mr-1.5" />
                    Delete Permanently
                  </>
                )}
              </Button>
            </>
          }
        >
          <p className="text-xs text-ink-muted">
            {confirmDeleteIds && confirmDeleteIds.length > 1
              ? `${confirmDeleteIds.length} selected images will be removed from cloud storage and the database.`
              : 'The selected image will be removed from cloud storage and the database.'}
          </p>
        </Modal>
      </div>
    </ModuleGate>
  );
}
