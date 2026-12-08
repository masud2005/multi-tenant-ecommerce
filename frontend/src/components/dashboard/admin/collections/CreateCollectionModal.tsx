'use client';


import { asApiError } from '@/lib/api-error';
import React, { useState, useMemo, useRef, useEffect } from 'react';
import { toast } from 'sonner';
import {
  Sparkles,
  Hand,
  Search,
  Check,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
  Upload,
  Image as ImageIcon,
  Trash2,
  UploadCloud,
  FolderOpen,
  Loader2,
} from 'lucide-react';
import { MediaPickerModal } from '@/components/dashboard/admin/media/MediaPickerModal';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { Select } from '@/components/ui/Select';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/Switch';
import { cn } from '@/lib/utils';
import { collectionService } from '@/services/collection-service';
import { productService } from '@/services/product-service';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import type { Product } from '@/types/product';
import type { CollectionItem, CollectionType, CollectionRule } from '@/types/collection';

type ImageMode = 'upload' | 'url' | 'products';

interface UploadedImageState {
  file?: File;
  url: string;
  name: string;
  size?: string;
}

const typeOptions: [CollectionType, string, string, React.ReactNode][] = [
  [
    'rule',
    'Automated',
    'Products matching rules are added automatically',
    <Sparkles key="rule-icon" className="h-4 w-4 text-clay" aria-hidden />,
  ],
  [
    'manual',
    'Manual',
    'Choose products one by one by hand',
    <Hand key="manual-icon" className="h-4 w-4 text-ink-muted" aria-hidden />,
  ],
];

interface CreateCollectionModalProps {
  open: boolean;
  onClose: () => void;
  /** @deprecated Ignored: the picker and rule preview query the server. */
  products?: Product[];
  initialCollection?: CollectionItem | null;
  onSaveCollection?: (collection: CollectionItem, isNew: boolean) => void;
  onCreateCollection?: (newCollection: CollectionItem) => void;
}

interface CollectionFormProps {
  initialCollection?: CollectionItem | null;
  onClose: () => void;
  onSaveCollection?: (collection: CollectionItem, isNew: boolean) => void;
  onCreateCollection?: (newCollection: CollectionItem) => void;
}

function parseInitialRule(initialCollection?: CollectionItem | null): CollectionRule {
  if (!initialCollection) {
    return { field: 'Tag', op: 'contains', value: 'eid' };
  }
  if (initialCollection.ruleDetails) {
    return initialCollection.ruleDetails;
  }
  if (initialCollection.rule) {
    const parts = initialCollection.rule.match(/(\w+)\s+(contains|equals|is less than)\s+"?([^"]+)"?/i);
    if (parts) {
      return { field: parts[1], op: parts[2], value: parts[3] };
    }
  }
  return { field: 'Tag', op: 'contains', value: 'eid' };
}

const PICKER_PAGE_SIZE = 20;
const RULE_SAMPLE_SIZE = 10;

function CollectionForm({
  initialCollection,
  onClose,
  onSaveCollection,
  onCreateCollection,
}: CollectionFormProps) {
  const isEditing = Boolean(initialCollection);
  const initialImage = initialCollection?.image || '';

  const [title, setTitle] = useState(initialCollection?.name || '');
  const [description, setDescription] = useState(initialCollection?.description || '');
  const [type, setType] = useState<CollectionType>(initialCollection?.type || 'rule');
  const [rule, setRule] = useState<CollectionRule>(() => parseInitialRule(initialCollection));
  // Manual selection: product ids in display order, plus the loaded products for display
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedById, setSelectedById] = useState<Record<string, Product>>({});
  // Editing a manual collection: its current products are loaded from the server first.
  // Until then (or if that fails) the product list is not sent, so it is never wiped by mistake.
  const needsMembers = Boolean(
    initialCollection && String(initialCollection.type ?? 'manual').toLowerCase() === 'manual',
  );
  const [membersState, setMembersState] = useState<'loading' | 'ready' | 'failed'>(
    needsMembers ? 'loading' : 'ready',
  );
  const [productSearch, setProductSearch] = useState('');
  const debouncedProductSearch = useDebouncedValue(productSearch.trim(), 300);
  const [pickerItems, setPickerItems] = useState<Product[]>([]);
  const [pickerPage, setPickerPage] = useState(1);
  const [pickerMeta, setPickerMeta] = useState<{ total: number; hasNextPage: boolean } | null>(
    null,
  );
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [isFeatured, setIsFeatured] = useState(Boolean(initialCollection?.isFeatured));
  const [isActive, setIsActive] = useState(initialCollection?.isActive ?? true);
  const [seoTitle, setSeoTitle] = useState(initialCollection?.seoTitle || '');
  const [seoDescription, setSeoDescription] = useState(initialCollection?.seoDescription || '');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Exclusive Image Mode & States
  const [imageMode, setImageMode] = useState<ImageMode>(() => {
    if (initialImage.startsWith('data:') || initialImage.startsWith('blob:')) return 'upload';
    if (initialImage.startsWith('http://') || initialImage.startsWith('https://')) return 'url';
    return 'upload';
  });

  const [uploadedImage, setUploadedImage] = useState<UploadedImageState | null>(() => {
    if (initialImage && (initialImage.startsWith('data:') || initialImage.startsWith('blob:'))) {
      return { url: initialImage, name: 'Current banner image' };
    }
    return null;
  });

  const [urlImage, setUrlImage] = useState(() => {
    if (initialImage && (initialImage.startsWith('http://') || initialImage.startsWith('https://'))) {
      return initialImage;
    }
    return '';
  });

  const [productSelectedImage, setProductSelectedImage] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [mediaPickerOpen, setMediaPickerOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ---- Editing a manual collection: load its current products (all pages)
  const collectionRef = initialCollection?.id || initialCollection?.slug || '';
  useEffect(() => {
    if (!needsMembers || !collectionRef) return;
    let cancelled = false;
    productService
      .getProducts({ collection: collectionRef, status: 'all' })
      .then((list) => {
        if (cancelled) return;
        setSelectedIds(list.map((p) => p.id));
        setSelectedById(Object.fromEntries(list.map((p) => [p.id, p])));
        setMembersState('ready');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.error('Failed to load collection products:', err);
        setMembersState('failed');
      });
    return () => {
      cancelled = true;
    };
  }, [needsMembers, collectionRef]);

  // ---- Manual picker: server-side search and paging ("Load more")
  const [prevPickerSearch, setPrevPickerSearch] = useState(debouncedProductSearch);
  if (prevPickerSearch !== debouncedProductSearch) {
    setPrevPickerSearch(debouncedProductSearch);
    setPickerPage(1);
  }

  const pickerRequestId = useRef(0);
  useEffect(() => {
    if (type !== 'manual') return;
    const id = ++pickerRequestId.current;
    const controller = new AbortController();
    setPickerLoading(true);
    setPickerError(null);
    productService
      .listProducts(
        {
          search: debouncedProductSearch || undefined,
          page: pickerPage,
          limit: PICKER_PAGE_SIZE,
          sortBy: 'order',
        },
        false,
        { signal: controller.signal },
      )
      .then(({ items, meta }) => {
        if (id !== pickerRequestId.current) return;
        setPickerItems((prev) => (pickerPage === 1 ? items : [...prev, ...items]));
        setPickerMeta({ total: meta.total, hasNextPage: meta.hasNextPage });
      })
      .catch((err: unknown) => {
        if (id !== pickerRequestId.current || controller.signal.aborted) return;
        setPickerError(asApiError(err).message || 'Products could not be loaded');
      })
      .finally(() => {
        if (id === pickerRequestId.current) setPickerLoading(false);
      });
    return () => controller.abort();
  }, [type, debouncedProductSearch, pickerPage]);

  // ---- Automated rule: count and sample evaluated on the server (same logic as the saved rule)
  const debouncedRule = useDebouncedValue(rule, 350);
  const [ruleTotal, setRuleTotal] = useState<number | null>(null);
  const [ruleSample, setRuleSample] = useState<Product[]>([]);
  const [ruleLoading, setRuleLoading] = useState(false);
  const [ruleError, setRuleError] = useState(false);
  useEffect(() => {
    if (type !== 'rule') return;
    const controller = new AbortController();
    setRuleLoading(true);
    setRuleError(false);
    productService
      .listProducts(
        {
          ruleField: debouncedRule.field as 'Tag' | 'Title' | 'Price',
          ruleOp: debouncedRule.op,
          ruleValue: debouncedRule.value,
          limit: RULE_SAMPLE_SIZE,
          sortBy: 'order',
        },
        false,
        { signal: controller.signal },
      )
      .then(({ items, meta }) => {
        setRuleSample(items);
        setRuleTotal(meta.total);
        setRuleLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setRuleSample([]);
        setRuleTotal(null);
        setRuleError(true);
        setRuleLoading(false);
      });
    return () => controller.abort();
  }, [type, debouncedRule]);

  const selectedProducts = useMemo(
    () => selectedIds.map((id) => selectedById[id]).filter((p): p is Product => Boolean(p)),
    [selectedIds, selectedById],
  );

  // Candidate images from products
  const suggestedImages = useMemo(() => {
    const pool = type === 'rule' ? ruleSample : selectedProducts;
    const imgs: string[] = [];
    pool.forEach((p) => {
      if (p.images?.[0] && !imgs.includes(p.images[0])) {
        imgs.push(p.images[0]);
      }
    });
    return imgs.slice(0, 8);
  }, [type, ruleSample, selectedProducts]);

  // Handle local file upload
  const handleFileUpload = (file: File) => {
    if (!file.type.startsWith('image/')) {
      toast.error('Please choose a valid image file (PNG, JPG, WEBP, AVIF)');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Image size must be less than 5MB');
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      const result = e.target?.result as string;
      setUploadedImage({
        file,
        url: result,
        name: file.name,
        size: `${(file.size / 1024).toFixed(1)} KB`,
      });
      setImageMode('upload');
      toast.success(`Image "${file.name}" loaded for collection`);
    };
    reader.readAsDataURL(file);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFileUpload(e.dataTransfer.files[0]);
    }
  };

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const toggleProductSelect = (p: Product) => {
    setSelectedById((prev) => (prev[p.id] ? prev : { ...prev, [p.id]: p }));
    setSelectedIds((prev) =>
      prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]
    );
  };

  // Adds the products currently shown in the picker (search results loaded so far)
  const handleSelectShown = () => {
    setSelectedById((prev) => {
      const next = { ...prev };
      pickerItems.forEach((p) => {
        next[p.id] = p;
      });
      return next;
    });
    setSelectedIds((prev) => Array.from(new Set([...prev, ...pickerItems.map((p) => p.id)])));
  };

  const handleDeselectAll = () => {
    setSelectedIds([]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      toast.error('Please enter a collection title');
      return;
    }

    const slug =
      initialCollection?.slug ||
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');

    // Single Authoritative Image Source based on active imageMode
    let finalImage = '';
    if (imageMode === 'upload' && uploadedImage?.url) {
      finalImage = uploadedImage.url;
    } else if (imageMode === 'url' && urlImage.trim()) {
      finalImage = urlImage.trim();
    } else if (imageMode === 'products' && productSelectedImage) {
      finalImage = productSelectedImage;
    } else if (imageMode === 'products') {
      finalImage = suggestedImages[0] || '';
    }

    if (type === 'manual' && membersState === 'loading') {
      toast.error('Still loading the products in this collection — try again in a moment');
      return;
    }

    const finalDescription =
      description.trim() ||
      (type === 'rule'
        ? `Automated collection based on ${rule.field} ${rule.op} "${rule.value}".`
        : `Handpicked selection of ${selectedIds.length} items.`);

    // Manual list is sent only when it is known in full (never wipe it after a failed load)
    const productIds = type === 'manual' && membersState === 'ready' ? selectedIds : undefined;

    const formattedRule =
      type === 'rule' ? `${rule.field} ${rule.op} "${rule.value}"` : undefined;

    const savedCol: CollectionItem = {
      slug,
      name: title.trim(),
      description: finalDescription,
      image: finalImage,
      type,
      rule: formattedRule,
      ruleDetails: type === 'rule' ? rule : undefined,
      productSlugs:
        type === 'manual' ? selectedProducts.map((p) => p.slug) : ruleSample.map((p) => p.slug),
      productCount: type === 'manual' ? selectedIds.length : (ruleTotal ?? undefined),
      isFeatured,
      isActive,
      seoTitle: seoTitle.trim() || title.trim(),
      seoDescription: seoDescription.trim() || finalDescription,
    };

    setIsSubmitting(true);
    try {
      if (!isEditing) {
        // 1. Call backend API to create collection in PostgreSQL DB
        await collectionService.createCollection({
          name: title.trim(),
          slug,
          description: finalDescription,
          image: finalImage || undefined,
          seoTitle: seoTitle.trim() || undefined,
          seoDescription: seoDescription.trim() || undefined,
          type: type.toUpperCase() as 'MANUAL' | 'RULE',
          rule: type === 'rule' ? rule : undefined,
          productIds,
          isActive,
          isFeatured,
        });
      } else if (initialCollection) {
        // 2. Call backend API to update existing collection in PostgreSQL DB
        await collectionService.updateCollection(initialCollection.slug, {
          name: title.trim(),
          slug,
          description: finalDescription,
          image: finalImage || undefined,
          seoTitle: seoTitle.trim() || undefined,
          seoDescription: seoDescription.trim() || undefined,
          type: type.toUpperCase() as 'MANUAL' | 'RULE',
          rule: type === 'rule' ? rule : undefined,
          productIds,
          isActive,
          isFeatured,
        });
      }

      if (onSaveCollection) {
        onSaveCollection(savedCol, !isEditing);
      } else if (onCreateCollection) {
        onCreateCollection(savedCol);
      }

      toast.success(
        isEditing
          ? `Collection "${savedCol.name}" updated successfully`
          : `Collection "${savedCol.name}" created successfully!`
      );
      onClose();
    } catch (error: unknown) {
      console.error('Failed to save collection:', error);
      toast.error(asApiError(error).message || 'Failed to save collection');
    } finally {
      setIsSubmitting(false);
    }
  };


  return (
    <form onSubmit={handleSubmit} className="space-y-6 pb-2">
      {/* Basic Information */}
      <div className="space-y-4">
        <Input
          label="Collection Title"
          placeholder="e.g. Eid Festive Edit 2026, Summer Silks"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
          autoFocus
        />

        <Textarea
          label="Description"
          placeholder="Give your collection a brief story, theme note, or promotional message..."
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={2}
        />
      </div>

      {/* Collection Type Selection */}
      <div>
        <label className="mb-2 block text-sm font-medium text-ink">Collection Type</label>
        <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Collection type">
          {typeOptions.map(([v, t, d, icon]) => {
            const isChecked = type === v;
            return (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={isChecked}
                onClick={() => setType(v)}
                className={cn(
                  'rounded-lg border p-3.5 text-left transition-all cursor-pointer flex items-start gap-3',
                  isChecked
                    ? 'border-ink ring-2 ring-ink/10 bg-canvas/60 shadow-xs'
                    : 'border-line-strong bg-surface hover:bg-subtle/50'
                )}
              >
                <div className="mt-0.5 shrink-0">{icon}</div>
                <div>
                  <span className="block text-sm font-semibold text-ink">{t}</span>
                  <span className="block text-xs text-ink-muted mt-0.5 leading-relaxed">{d}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* AUTOMATED RULE SECTION */}
      {type === 'rule' && (
        <div className="rounded-xl border border-line bg-canvas/30 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-ink flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-clay" />
              <span>Condition Rules</span>
            </span>
            <span className="flex items-center gap-1.5 text-xs text-ink-muted" aria-live="polite">
              {ruleLoading && <Loader2 className="h-3 w-3 animate-spin text-clay" aria-hidden />}
              {ruleError ? (
                <span className="text-danger">Could not check matches</span>
              ) : (
                <>
                  <span className="font-semibold text-ink tabular-nums">{ruleTotal ?? '…'}</span>{' '}
                  products match
                </>
              )}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <Select
              label="Field"
              aria-label="Field"
              value={rule.field}
              onChange={(e) => setRule({ ...rule, field: e.target.value })}
              options={['Tag', 'Title', 'Price']}
            />
            <Select
              label="Operator"
              aria-label="Operator"
              value={rule.op}
              onChange={(e) => setRule({ ...rule, op: e.target.value })}
              options={rule.field === 'Price' ? ['is less than'] : ['contains', 'equals']}
            />
            <Input
              label="Value"
              aria-label="Value"
              value={rule.value}
              onChange={(e) => setRule({ ...rule, value: e.target.value })}
              placeholder={rule.field === 'Price' ? 'e.g. 2000' : 'e.g. silk, handwoven, eid'}
            />
          </div>

          {ruleSample.length > 0 ? (
            <div className="pt-2">
              <p className="text-xs text-ink-muted mb-2">Live matching preview:</p>
              <div className="flex flex-wrap gap-2">
                {ruleSample.map((p) => (
                  <div
                    key={p.id}
                    className="group relative h-14 w-12 overflow-hidden rounded-md border border-line bg-subtle"
                    title={`${p.title} (৳${p.salePrice ?? p.price})`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {p.images?.[0] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={p.images[0]}
                        alt={p.title}
                        className="h-full w-full object-cover transition-transform group-hover:scale-110"
                      />
                    ) : null}
                  </div>
                ))}
                {(ruleTotal ?? 0) > ruleSample.length && (
                  <div className="flex h-14 w-12 items-center justify-center rounded-md border border-dashed border-line bg-surface text-xs font-medium text-ink-muted">
                    +{(ruleTotal ?? 0) - ruleSample.length}
                  </div>
                )}
              </div>
            </div>
          ) : ruleLoading || ruleError || ruleTotal === null ? null : (
            <p className="text-xs text-warning pt-1">
              No products currently match this rule. You can still save it and products will be added automatically when tags/prices change.
            </p>
          )}
        </div>
      )}

      {/* MANUAL PRODUCT PICKER SECTION (server-side search & paging) */}
      {type === 'manual' && (
        <div className="rounded-xl border border-line bg-surface p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-sm font-semibold text-ink flex items-center gap-1.5">
                <Hand className="h-4 w-4 text-ink-muted" />
                <span>Select Products for Collection</span>
              </span>
              <p className="text-xs text-ink-muted mt-0.5" aria-live="polite">
                {membersState === 'loading' ? (
                  'Loading the products in this collection…'
                ) : membersState === 'failed' ? (
                  <span className="text-danger">
                    Current products could not be loaded — the product list will be kept as it is.
                  </span>
                ) : (
                  <>
                    {selectedIds.length} selected
                    {pickerMeta && !debouncedProductSearch
                      ? ` of ${pickerMeta.total} products`
                      : ''}
                  </>
                )}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleSelectShown}
                disabled={membersState !== 'ready' || pickerItems.length === 0}
                className="text-xs h-7 px-2 cursor-pointer"
              >
                Select shown ({pickerItems.length})
              </Button>
              {selectedIds.length > 0 && membersState === 'ready' && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleDeselectAll}
                  className="text-xs h-7 px-2 text-ink-muted hover:text-danger cursor-pointer"
                >
                  Clear all
                </Button>
              )}
            </div>
          </div>

          {/* Selected products (chips) */}
          {selectedProducts.length > 0 && (
            <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
              {selectedProducts.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => toggleProductSelect(p)}
                  className="inline-flex max-w-[200px] items-center gap-1 rounded-full border border-line bg-canvas/60 px-2 py-0.5 text-xs text-ink hover:border-danger hover:text-danger cursor-pointer"
                  title={`Remove ${p.title}`}
                >
                  <span className="truncate">{p.title}</span>
                  <span aria-hidden>×</span>
                </button>
              ))}
            </div>
          )}

          {/* Search filter for picker */}
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-ink-muted" />
            <input
              type="text"
              placeholder="Search products by title, SKU, category, brand or tag..."
              aria-label="Search products"
              value={productSearch}
              onChange={(e) => setProductSearch(e.target.value)}
              className="h-9 w-full rounded-md border border-line bg-canvas/50 pl-9 pr-3 text-xs text-ink placeholder:text-ink-muted focus:border-clay focus:outline-none focus:ring-1 focus:ring-clay/30"
            />
          </div>

          {/* Scrollable list of selectable products */}
          <div className="max-h-56 overflow-y-auto rounded-lg border border-line divide-y divide-line/60 bg-surface">
            {pickerError && pickerItems.length === 0 ? (
              <div className="p-6 text-center text-xs text-danger" role="alert">
                {pickerError}
              </div>
            ) : pickerItems.length === 0 ? (
              <div className="flex items-center justify-center gap-2 p-6 text-center text-xs text-ink-muted">
                {pickerLoading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-clay" /> Loading products…
                  </>
                ) : debouncedProductSearch ? (
                  <>No products found matching &quot;{debouncedProductSearch}&quot;</>
                ) : (
                  'No products yet'
                )}
              </div>
            ) : (
              <>
                {pickerItems.map((p) => {
                  const isSelected = selectedSet.has(p.id);
                  const disabled = membersState !== 'ready';
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={disabled}
                      aria-pressed={isSelected}
                      onClick={() => toggleProductSelect(p)}
                      className={cn(
                        'flex w-full items-center gap-3 px-3 py-2 text-left transition-colors select-none',
                        disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                        isSelected ? 'bg-canvas/80' : 'hover:bg-subtle/50'
                      )}
                    >
                      <div
                        className={cn(
                          'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
                          isSelected
                            ? 'border-ink bg-ink text-canvas'
                            : 'border-line-strong bg-surface'
                        )}
                      >
                        {isSelected && <Check className="h-3 w-3" strokeWidth={3} />}
                      </div>

                      <div className="h-10 w-9 shrink-0 overflow-hidden rounded bg-subtle">
                        {p.images?.[0] ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={p.images[0]}
                            alt={p.title}
                            className="h-full w-full object-cover"
                          />
                        ) : null}
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-ink">{p.title}</p>
                        <p className="text-xs text-ink-muted capitalize">
                          {p.category} &bull; ৳{p.salePrice ?? p.price}
                        </p>
                      </div>

                      {isSelected && (
                        <span className="shrink-0 text-xs font-medium text-clay">
                          Added
                        </span>
                      )}
                    </button>
                  );
                })}
                {pickerMeta?.hasNextPage && (
                  <div className="p-2 text-center">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={pickerLoading}
                      onClick={() => setPickerPage((n) => n + 1)}
                      className="text-xs h-7 px-3 cursor-pointer"
                    >
                      {pickerLoading ? (
                        <>
                          <Loader2 className="h-3 w-3 animate-spin" /> Loading…
                        </>
                      ) : (
                        `Load more (${pickerMeta.total - pickerItems.length} more)`
                      )}
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* EXCLUSIVE BANNER IMAGE SELECTION SECTION */}
      <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
        {/* Header with Exclusive Mode Switcher */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <label className="block text-sm font-semibold text-ink">
              Collection Banner Image
            </label>
            <p className="text-xs text-ink-muted mt-0.5">
              Choose only one active method for the banner.
            </p>
          </div>

          {/* Mode Switcher Tabs */}
          <div className="inline-flex rounded-lg border border-line bg-canvas/60 p-1 text-xs">
            <button
              type="button"
              onClick={() => setImageMode('upload')}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-all cursor-pointer',
                imageMode === 'upload'
                  ? 'bg-ink text-canvas shadow-xs'
                  : 'text-ink-muted hover:text-ink'
              )}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Upload</span>
            </button>

            <button
              type="button"
              onClick={() => setMediaPickerOpen(true)}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-all cursor-pointer',
                imageMode === 'url'
                  ? 'bg-ink text-canvas shadow-xs'
                  : 'text-ink-muted hover:text-ink'
              )}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>Media Library</span>
            </button>

            <button
              type="button"
              onClick={() => setImageMode('products')}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-all cursor-pointer',
                imageMode === 'products'
                  ? 'bg-ink text-canvas shadow-xs'
                  : 'text-ink-muted hover:text-ink'
              )}
            >
              <ImageIcon className="h-3.5 w-3.5" />
              <span>From Products</span>
            </button>
          </div>
        </div>

        <MediaPickerModal
          open={mediaPickerOpen}
          onClose={() => setMediaPickerOpen(false)}
          selectedUrls={urlImage ? [urlImage] : []}
          title="Select collection banner from Media Library"
          onSelect={(urls) => {
            if (urls[0]) {
              setUploadedImage(null);
              setProductSelectedImage('');
              setUrlImage(urls[0]);
              setImageMode('url');
              toast.success('Collection banner selected from Media Library');
            }
          }}
        />

        {/* 1. FILE UPLOAD MODE */}
        {imageMode === 'upload' && (
          <div className="space-y-3 pt-1">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/avif"
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files[0]) {
                  handleFileUpload(e.target.files[0]);
                }
              }}
            />

            {uploadedImage?.url ? (
              <div className="flex flex-col sm:flex-row gap-4 items-start rounded-xl border border-line bg-canvas/30 p-3.5">
                <div className="relative aspect-[16/9] w-full sm:w-44 shrink-0 overflow-hidden rounded-lg border border-line bg-subtle">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={uploadedImage.url}
                    alt={uploadedImage.name}
                    className="h-full w-full object-cover"
                  />
                  <span className="absolute bottom-1 right-1 rounded bg-ink/75 px-1.5 py-0.5 text-xs font-medium text-white">
                    Active Upload
                  </span>
                </div>

                <div className="flex-1 min-w-0 space-y-2 py-0.5">
                  <div>
                    <p className="truncate text-xs font-semibold text-ink">
                      {uploadedImage.name}
                    </p>
                    {uploadedImage.size && (
                      <p className="text-xs text-ink-muted mt-0.5">
                        Size: {uploadedImage.size} &bull; Ready to save
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => fileInputRef.current?.click()}
                      className="text-xs h-7.5 px-2.5 cursor-pointer"
                    >
                      <Upload className="h-3 w-3 mr-1" />
                      Replace file
                    </Button>

                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setUploadedImage(null)}
                      className="text-xs h-7.5 px-2 text-danger hover:bg-danger-soft/60 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3 mr-1" />
                      Remove
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={cn(
                  'flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition-all cursor-pointer select-none',
                  isDragging
                    ? 'border-clay bg-clay/10 scale-[0.99]'
                    : 'border-line-strong hover:border-ink hover:bg-subtle/30 bg-canvas/20'
                )}
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-surface shadow-xs border border-line text-ink">
                  <UploadCloud className="h-5 w-5 text-clay" />
                </div>
                <p className="mt-3 text-xs font-semibold text-ink">
                  Click to browse or drag and drop image here
                </p>
                <p className="mt-1 text-xs text-ink-muted">
                  Supports PNG, JPG, WebP, AVIF up to 5MB (Recommended: 16:9 banner)
                </p>
              </div>
            )}
          </div>
        )}

        {/* 2. MEDIA LIBRARY MODE */}
        {imageMode === 'url' && (
          <div className="space-y-3 pt-1">
            <div className="flex flex-col sm:flex-row gap-4 items-start rounded-xl border border-line bg-canvas/30 p-3.5">
              <div className="relative aspect-[16/9] w-full sm:w-44 shrink-0 overflow-hidden rounded-lg border border-line bg-subtle">
                {urlImage.trim() ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={urlImage.trim()}
                    alt="Selected banner"
                    className="h-full w-full object-cover"
                  />
                ) : null}
                <span className="absolute bottom-1 right-1 rounded bg-ink/75 px-1.5 py-0.5 text-xs font-medium text-white">
                  {urlImage.trim() ? 'Media Library' : 'No image selected'}
                </span>
              </div>

              <div className="flex-1 w-full space-y-2 py-0.5">
                <p className="text-xs font-semibold text-ink">
                  {urlImage.trim() ? 'Selected from Media Library' : 'Choose a banner from Media Library'}
                </p>
                <p className="text-xs text-ink-muted">
                  Pick any uploaded store asset from your Media Library for this collection banner.
                </p>
                <div className="flex items-center gap-2 pt-1">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setMediaPickerOpen(true)}
                    className="text-xs h-7.5 px-2.5 cursor-pointer"
                  >
                    <FolderOpen className="h-3.5 w-3.5 mr-1" />
                    {urlImage.trim() ? 'Change image' : 'Browse Media Library'}
                  </Button>
                  {urlImage.trim() && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setUrlImage('')}
                      className="text-xs h-7.5 px-2.5 text-danger hover:bg-danger/10 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5 mr-1" />
                      Remove
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 3. PICK FROM PRODUCTS MODE */}
        {imageMode === 'products' && (
          <div className="space-y-3 pt-1">
            <div className="flex flex-col sm:flex-row gap-4 items-start">
              <div className="relative aspect-[16/9] w-full sm:w-44 shrink-0 overflow-hidden rounded-lg border border-line bg-subtle">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {productSelectedImage || suggestedImages[0] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={productSelectedImage || suggestedImages[0]}
                    alt="Product Selected"
                    className="h-full w-full object-cover"
                  />
                ) : null}
                <span className="absolute bottom-1 right-1 rounded bg-clay px-1.5 py-0.5 text-xs font-medium text-white">
                  From Product
                </span>
              </div>

              <div className="flex-1 space-y-2">
                <span className="block text-xs font-medium text-ink">
                  Click any product image below to set as collection cover:
                </span>
                <div className="flex flex-wrap gap-2">
                  {suggestedImages.map((imgUrl, idx) => {
                    const isSelected =
                      productSelectedImage === imgUrl ||
                      (!productSelectedImage && idx === 0);
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setProductSelectedImage(imgUrl)}
                        className={cn(
                          'relative h-11 w-14 overflow-hidden rounded-md border transition-all cursor-pointer',
                          isSelected
                            ? 'border-clay ring-2 ring-clay/50 scale-105 shadow-xs'
                            : 'border-line hover:border-ink-muted opacity-80 hover:opacity-100'
                        )}
                        title="Select this image"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={imgUrl}
                          alt="Thumbnail"
                          className="h-full w-full object-cover"
                        />
                        {isSelected && (
                          <div className="absolute inset-0 bg-ink/20 flex items-center justify-center">
                            <Check className="h-4 w-4 text-white drop-shadow-md" strokeWidth={3} />
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Active Source Indicator Pill */}
        <div className="flex items-center justify-between border-t border-line/60 pt-2.5 text-xs text-ink-muted">
          <span>Active image source:</span>
          <span className="font-semibold text-ink capitalize flex items-center gap-1">
            {imageMode === 'upload' && <Upload className="h-3 w-3 text-clay" />}
            {imageMode === 'url' && <FolderOpen className="h-3 w-3 text-clay" />}
            {imageMode === 'products' && <ImageIcon className="h-3 w-3 text-clay" />}
            {imageMode === 'upload' ? 'Local File Upload' : imageMode === 'url' ? 'Media Library' : 'Product Selection'}
          </span>
        </div>
      </div>

      {/* Collapsible Display & SEO settings */}
      <div className="rounded-xl border border-line bg-surface overflow-hidden">
        <button
          type="button"
          onClick={() => setShowAdvanced(!showAdvanced)}
          className="flex w-full items-center justify-between p-3.5 text-left text-sm font-medium text-ink hover:bg-subtle/40 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-ink-muted" />
            <span>Display &amp; SEO Options</span>
          </div>
          {showAdvanced ? (
            <ChevronUp className="h-4 w-4 text-ink-muted" />
          ) : (
            <ChevronDown className="h-4 w-4 text-ink-muted" />
          )}
        </button>

        {showAdvanced && (
          <div className="space-y-4 border-t border-line p-4 bg-canvas/10 animate-in fade-in duration-150">
            <div className="flex flex-wrap items-center gap-6">
              <Switch
                checked={isFeatured}
                onChange={setIsFeatured}
                label="Feature this collection on storefront homepage"
              />
              <Switch
                checked={isActive}
                onChange={setIsActive}
                label="Collection is active &amp; visible to buyers"
              />
            </div>

            <div className="space-y-3 pt-2">
              <Input
                label="SEO Meta Title"
                placeholder={title || 'e.g. Exclusive Eid Collection 2026 | Tanti'}
                value={seoTitle}
                onChange={(e) => setSeoTitle(e.target.value)}
              />

              <Textarea
                label="SEO Meta Description"
                placeholder="Summary for search engines (Google) and social share previews..."
                value={seoDescription}
                onChange={(e) => setSeoDescription(e.target.value)}
                rows={2}
              />
            </div>
          </div>
        )}
      </div>

      <div className="flex justify-end gap-2 border-t border-line pt-4">
        <Button variant="ghost" onClick={onClose} type="button" disabled={isSubmitting}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={isSubmitting}>
          {isEditing ? 'Save changes' : 'Create collection'}
        </Button>
      </div>
    </form>
  );
}

export function CreateCollectionModal({
  open,
  onClose,
  initialCollection,
  onSaveCollection,
  onCreateCollection,
}: CreateCollectionModalProps) {
  if (!open) return null;

  const isEditing = Boolean(initialCollection);
  const formKey = initialCollection ? `edit-${initialCollection.slug}` : 'create-new';

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title={isEditing ? 'Edit collection' : 'Create collection'}
      description={
        isEditing
          ? 'Update collection details, rules, or banner image.'
          : 'Group products into an automated or handpicked collection.'
      }
    >
      <CollectionForm
        key={formKey}
        initialCollection={initialCollection}
        onClose={onClose}
        onSaveCollection={onSaveCollection}
        onCreateCollection={onCreateCollection}
      />
    </Modal>
  );
}
