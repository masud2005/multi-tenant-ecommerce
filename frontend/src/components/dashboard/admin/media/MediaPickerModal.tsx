'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Search,
  UploadCloud,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/button';
import { mediaService, type MediaAsset } from '@/services/media-service';
import { BulkMediaUploadModal } from './BulkMediaUploadModal';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { cn } from '@/utils/cn';

const PICKER_PAGE_SIZE = 40;

interface MediaPickerModalProps {
  open: boolean;
  onClose: () => void;
  onSelect: (urls: string[]) => void;
  multiple?: boolean;
  selectedUrls?: string[];
  title?: string;
}

export function MediaPickerModal({
  open,
  onClose,
  onSelect,
  multiple = false,
  selectedUrls = [],
  title,
}: MediaPickerModalProps) {
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [loadedPage, setLoadedPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState<number | null>(null);
  const debouncedSearch = useDebouncedValue(search.trim(), 350);

  // Search runs on the server; pages are appended with "Load more"
  const requestId = useRef(0);
  const fetchPage = useCallback(
    async (pageToLoad: number) => {
      const id = ++requestId.current;
      if (pageToLoad === 1) setIsLoading(true);
      else setIsLoadingMore(true);
      try {
        const res = await mediaService.getMedia({
          search: debouncedSearch || undefined,
          page: pageToLoad,
          limit: PICKER_PAGE_SIZE,
        });
        if (id !== requestId.current) return; // a newer request is in flight
        const pageAssets = res?.data?.assets || [];
        const pagination = res?.data?.pagination;
        setAssets((prev) => {
          if (pageToLoad === 1) return pageAssets;
          const seen = new Set(prev.map((a) => a.id));
          return [...prev, ...pageAssets.filter((a) => !seen.has(a.id))];
        });
        setLoadedPage(pageToLoad);
        setTotal(pagination?.total ?? null);
        setHasMore(
          pagination
            ? (pagination.hasNextPage ?? pagination.page < pagination.totalPages)
            : false,
        );
      } catch {
        if (id !== requestId.current) return;
        if (pageToLoad === 1) {
          setAssets([]);
          setHasMore(false);
          setTotal(null);
        }
      } finally {
        if (id === requestId.current) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    [debouncedSearch],
  );

  const loadAssets = useCallback(() => fetchPage(1), [fetchPage]);

  // Clear the selection each time the picker opens (not on every search)
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setPicked([]);
  }

  useEffect(() => {
    if (!open) return;
    void loadAssets();
  }, [open, loadAssets]);

  const toggleUrl = (url: string) => {
    if (!multiple) {
      setPicked((prev) => (prev[0] === url ? [] : [url]));
      return;
    }
    setPicked((prev) =>
      prev.includes(url) ? prev.filter((item) => item !== url) : [...prev, url],
    );
  };

  const handleConfirm = () => {
    if (picked.length === 0) return;
    onSelect(picked);
    setPicked([]);
    onClose();
  };

  const alreadyUsedSet = new Set(selectedUrls);

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={title || (multiple ? 'Select images from Media Library' : 'Choose image from Media Library')}
        description="Pick uploaded images from your store media library, or upload new ones."
        size="xl"
      >
        <div className="space-y-4">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search
                className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                aria-hidden
              />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search media by filename or alt text..."
                className="h-9 w-full rounded-md border border-line bg-surface pl-8 pr-3 text-sm text-ink placeholder:text-ink-muted focus:border-clay focus:outline-none"
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void loadAssets()}
              disabled={isLoading}
              className="cursor-pointer"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', isLoading && 'animate-spin')} />
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setUploadOpen(true)}
              className="cursor-pointer"
            >
              <UploadCloud className="h-3.5 w-3.5 mr-1.5" />
              Upload New
            </Button>
          </div>

          {/* Grid */}
          {isLoading && assets.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-14 text-center">
              <Loader2 className="h-7 w-7 animate-spin text-clay mb-2" />
              <p className="text-xs text-ink-muted">Loading Media Library...</p>
            </div>
          ) : assets.length === 0 ? (
            <div className="rounded-lg border border-dashed border-line bg-surface py-14 text-center">
              <ImageIcon className="h-9 w-9 text-ink-muted mx-auto mb-2" />
              <p className="text-sm font-medium text-ink">No images found</p>
              <p className="text-xs text-ink-muted mt-1">
                Upload images first to select them here.
              </p>
              <Button
                type="button"
                size="sm"
                onClick={() => setUploadOpen(true)}
                className="mt-3 cursor-pointer"
              >
                <UploadCloud className="h-3.5 w-3.5 mr-1.5" />
                Upload Images
              </Button>
            </div>
          ) : (
            <ul className="grid max-h-[380px] grid-cols-3 gap-3 overflow-y-auto pr-1 sm:grid-cols-4 md:grid-cols-5">
              {assets.map((asset) => {
                const pickIndex = picked.indexOf(asset.url);
                const isSelected = pickIndex !== -1;
                const isAlreadyAdded = alreadyUsedSet.has(asset.url);

                return (
                  <li key={asset.id}>
                    <button
                      type="button"
                      onClick={() => toggleUrl(asset.url)}
                      className={cn(
                        'group relative block w-full overflow-hidden rounded-md border text-left transition-all cursor-pointer',
                        isSelected
                          ? 'border-clay ring-2 ring-clay/40'
                          : 'border-line hover:border-ink/40',
                      )}
                    >
                      <div className="relative aspect-square w-full bg-surface">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={asset.url}
                          alt={asset.alt || asset.name}
                          className="h-full w-full object-cover"
                        />
                        {isSelected && (
                          <span className="absolute right-1.5 top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-clay px-1 text-[10px] font-semibold text-white shadow">
                            {multiple ? pickIndex + 1 : <Check className="h-3 w-3" />}
                          </span>
                        )}
                        {!isSelected && isAlreadyAdded && (
                          <span className="absolute left-1.5 top-1.5 rounded bg-ink/80 px-1.5 py-0.5 text-[10px] font-medium text-canvas">
                            In use
                          </span>
                        )}
                      </div>
                      <div className="bg-surface px-2 py-1.5">
                        <p className="truncate text-[11px] font-medium text-ink">
                          {asset.name}
                        </p>
                        <p className="truncate text-[10px] text-ink-muted">
                          {asset.size}
                        </p>
                      </div>
                    </button>
                  </li>
                );
              })}
              {hasMore && (
                <li className="col-span-full flex flex-col items-center gap-1 py-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void fetchPage(loadedPage + 1)}
                    disabled={isLoadingMore || isLoading}
                    className="cursor-pointer"
                  >
                    {isLoadingMore && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
                    Load more
                  </Button>
                  {total !== null && (
                    <span className="text-[11px] text-ink-muted">
                      Showing {assets.length} of {total}
                    </span>
                  )}
                </li>
              )}
            </ul>
          )}

          {/* Footer */}
          <div className="flex items-center justify-between border-t border-line pt-3">
            <span className="text-xs text-ink-muted">
              {picked.length > 0
                ? `${picked.length} image${picked.length > 1 ? 's' : ''} selected`
                : multiple
                  ? 'Click one or more images to select'
                  : 'Click an image to select'}
            </span>
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button
                type="button"
                onClick={handleConfirm}
                disabled={picked.length === 0}
                className="cursor-pointer"
              >
                {multiple
                  ? `Add ${picked.length || ''} Image${picked.length === 1 ? '' : 's'}`
                  : 'Use Selected Image'}
              </Button>
            </div>
          </div>
        </div>
      </Modal>

      <BulkMediaUploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onUploaded={() => void loadAssets()}
      />
    </>
  );
}
