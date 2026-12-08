'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { useStore } from '@/contexts/StoreContext';
import { emptyFilters, type FilterState } from '../ShopFilters';
import type { Sort, ActiveChip } from '../view';
import {
  productService,
  type ProductFacets,
  type ProductListQuery,
} from '@/services/product-service';
import type { PaginatedMeta, Product } from '@/types';
import { collectionService } from '@/services/collection-service';
import { brandService } from '@/services/brand-service';
import { categoryService } from '@/services/category-service';
import { analyticsService } from '@/services/analytics-service';
import type { CollectionItem } from '@/types/collection';
import type { BrandItem } from '@/types/brand';
import type { CategoryItemData } from '@/types/commerce';

const PAGE_SIZE = 12;

export type ShopMode = 'shop' | 'category' | 'collection' | 'brand' | 'search';

export function useShopProducts(mode: ShopMode = 'shop', slug?: string) {
  const { categories, collections: storeCollections, registerProducts } = useStore();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const q = searchParams.get('q') ?? '';
  const sub = searchParams.get('sub');

  const getInitialCategories = (): string[] => {
    const cat = searchParams.get('category');
    if (!cat) return [];
    return cat.includes(',') ? cat.split(',').map((s) => s.trim()).filter(Boolean) : [cat];
  };

  const [filters, setFilters] = useState<FilterState>(() => ({
    ...emptyFilters,
    categories: getInitialCategories(),
    onSale: searchParams.get('sale') === '1',
  }));
  const [sort, setSort] = useState<Sort>(
    (searchParams.get('sort') as Sort) ?? (mode === 'search' ? 'relevance' : 'featured')
  );
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [mobileFilters, setMobileFilters] = useState(false);

  // Reset filters on route/query change
  useEffect(() => {
    setFilters({
      ...emptyFilters,
      categories: getInitialCategories(),
      onSale: searchParams.get('sale') === '1',
    });
    setPage(1);
  }, [pathname, q, searchParams]);

  // Load detailed database metadata for category, collection, or brand
  const [dbCategory, setDbCategory] = useState<CategoryItemData | null>(null);
  const [dbCollection, setDbCollection] = useState<CollectionItem | null>(null);
  const [dbBrand, setDbBrand] = useState<BrandItem | null>(null);

  useEffect(() => {
    if (mode === 'category' && slug) {
      categoryService
        .getCategoryBySlugOrId(slug, true)
        .then((res) => {
          if (res?.data) {
            const d = res.data;
            setDbCategory({
              key: d.slug || d.id,
              name: d.name,
              image: d.image || '',
              blurb: d.description || '',
              subcategories: (d.children || []).map((ch) => ch.name),
              seoTitle: d.seoTitle || undefined,
              seoDescription: d.seoDescription || undefined,
            });
          }
        })
        .catch((err) => console.error('Failed to load category details from backend:', err));
    }

    if (mode === 'collection' && slug) {
      collectionService
        .getCollectionBySlugOrId(slug, true)
        .then((res) => {
          if (res?.data) {
            const d = res.data;
            setDbCollection({
              slug: d.slug,
              name: d.name,
              description: d.description || '',
              image: d.image || '',
              type: d.type?.toLowerCase() === 'rule' ? 'rule' : 'manual',
              ruleDetails: d.rule && typeof d.rule === 'object' ? d.rule : undefined,
              rule:
                d.rule && typeof d.rule === 'object'
                  ? `${d.rule.field || 'Tag'} ${d.rule.op || 'contains'} "${d.rule.value || ''}"`
                  : undefined,
              isFeatured: d.isFeatured,
              isActive: d.isActive,
              seoTitle: d.seoTitle || undefined,
              seoDescription: d.seoDescription || undefined,
            });
          }
        })
        .catch((err) => console.error('Failed to load collection details from backend:', err));
    }

    if (mode === 'brand' && slug) {
      brandService
        .getBrandBySlugOrId(slug, true)
        .then((res) => {
          if (res?.data) {
            const d = res.data;
            setDbBrand({
              id: d.id,
              name: d.name,
              slug: d.slug,
              description: d.description || '',
              logo: d.logo,
              isActive: d.isActive,
              _count: d._count,
            });
          }
        })
        .catch((err) => console.error('Failed to load brand details from backend:', err));
    }
  }, [mode, slug]);

  const selectedCatObj =
    filters.categories.length === 1
      ? categories.find(
          (c) =>
            c.key === filters.categories[0] ||
            c.key.toLowerCase() === filters.categories[0].toLowerCase() ||
            c.name.toLowerCase() === filters.categories[0].toLowerCase()
        )
      : undefined;

  const category =
    mode === 'category'
      ? dbCategory || categories.find((c) => c.key === slug)
      : selectedCatObj;
  const collection: CollectionItem | undefined =
    mode === 'collection'
      ? dbCollection ||
        (storeCollections || []).find((c) => c.slug === slug)
      : undefined;
  const brand: BrandItem | undefined =
    mode === 'brand' ? dbBrand || undefined : undefined;

  // ------------------------------------------------------------------
  // Server-side listing: filtering, sorting, pagination and facets all
  // happen in the backend. Only one page of products is ever loaded.
  // ------------------------------------------------------------------
  const searchTerm = mode === 'search' ? q.trim() : '';
  const listQuery = useMemo<ProductListQuery>(
    () => ({
      search: searchTerm || undefined,
      category: mode === 'category' ? slug : undefined,
      collection: mode === 'collection' ? slug : undefined,
      brand: mode === 'brand' ? slug : undefined,
      subcategory: sub || undefined,
      categories: filters.categories,
      brands: filters.brands,
      sizes: filters.sizes,
      colors: filters.colors,
      minPrice: filters.minPrice ? Number(filters.minPrice) || undefined : undefined,
      maxPrice: filters.maxPrice ? Number(filters.maxPrice) || undefined : undefined,
      inStock: filters.inStock || undefined,
      onSale: filters.onSale || undefined,
      minRating: filters.minRating || undefined,
    }),
    [searchTerm, mode, slug, sub, filters],
  );
  const queryKey = JSON.stringify(listQuery);
  // A search page with an empty query shows nothing (as before)
  const enabled = mode !== 'search' || searchTerm.length > 0;

  // Any change of filters, sort or page size starts again from page 1
  // (reset during render so no request is made for a stale page)
  const resetKey = `${queryKey}|${sort}|${pageSize}`;
  const [prevResetKey, setPrevResetKey] = useState(resetKey);
  if (prevResetKey !== resetKey) {
    setPrevResetKey(resetKey);
    setPage(1);
  }

  const [results, setResults] = useState<Product[]>([]);
  const [meta, setMeta] = useState<PaginatedMeta | null>(null);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!enabled) {
      setResults([]);
      setMeta(null);
      setSuggestion(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    productService
      .listProducts({ ...listQuery, sort, page, limit: pageSize }, true, {
        signal: controller.signal,
      })
      .then((res) => {
        if (controller.signal.aborted) return;
        // Asked for a page past the end (e.g. catalog changed): go to the last one
        if (res.items.length === 0 && page > 1 && res.meta.totalPages < page) {
          setPage(Math.max(1, res.meta.totalPages));
          return;
        }
        setResults(res.items);
        registerProducts?.(res.items); // quick view / compare open instantly
        setMeta(res.meta);
        setSuggestion(res.suggestion);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        console.error('Failed to load products:', err);
        setResults([]);
        setMeta(null);
        setLoading(false);
      });
    return () => controller.abort();
    // listQuery is represented by queryKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, queryKey, sort, page, pageSize, registerProducts]);

  // Facet counts (same query, without paging / sort)
  const [facetData, setFacetData] = useState<ProductFacets | null>(null);
  useEffect(() => {
    if (!enabled) {
      setFacetData(null);
      return;
    }
    const controller = new AbortController();
    productService
      .getProductFacets(listQuery, { signal: controller.signal })
      .then((f) => {
        if (!controller.signal.aborted) setFacetData(f);
      })
      .catch((err) => {
        if (!controller.signal.aborted) console.error('Failed to load filters:', err);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, queryKey]);

  // Products in the current scope before filters (one main category each)
  const scopeTotal = useMemo(
    () =>
      facetData
        ? facetData.categories
            .filter((c) => !c.parentId)
            .reduce((sum, c) => sum + c.count, 0)
        : null,
    [facetData],
  );

  // Record customer search query event for analytics exactly ONCE per intentional search submission
  const lastLoggedSearchRef = useRef<string>('');
  useEffect(() => {
    const cleanQ = q.trim().toLowerCase();
    if (
      mode === 'search' &&
      cleanQ.length >= 2 &&
      scopeTotal !== null &&
      lastLoggedSearchRef.current !== cleanQ
    ) {
      lastLoggedSearchRef.current = cleanQ;
      analyticsService.logCustomerSearch(cleanQ, scopeTotal);
    }
  }, [mode, q, scopeTotal]);

  const facets = useMemo(() => {
    const f = facetData;
    if (!f) {
      return { categories: [], brands: [], sizes: [], colors: [], inStockCount: 0, onSaleCount: 0 };
    }
    return {
      // Top-level categories only (subcategories are matched through their parent)
      categories: f.categories
        .filter((c) => !c.parentId && c.count > 0)
        .map((c) => ({ key: c.slug || c.id, label: c.name, count: c.count })),
      // Brands in the store's manual order (from the backend)
      brands: f.brands.map((b) => ({ key: b.name, count: b.count })),
      sizes: f.sizes.map((x) => ({ size: x.value, count: x.count })),
      colors: f.colors.map((c) => ({ name: c.name, hex: c.hex || '#d4d4d4', count: c.count })),
      inStockCount: f.inStockCount,
      onSaleCount: f.onSaleCount,
    };
  }, [facetData]);

  const total = meta?.total ?? 0;
  const hasBaseProducts = scopeTotal === null ? total > 0 : scopeTotal > 0;

  // "You might like" picks, only needed when nothing matches
  const [bestsellers, setBestsellers] = useState<Product[]>([]);
  const needBestsellers = !loading && enabled && total === 0;
  useEffect(() => {
    if (!needBestsellers || bestsellers.length > 0) return;
    productService
      .listProducts({ isBestseller: true, limit: 4 }, true)
      .then((res) => setBestsellers(res.items))
      .catch(() => {});
  }, [needBestsellers, bestsellers.length]);

  // 4. Compute active filter chips
  const activeChips: ActiveChip[] = useMemo(() => [
    ...filters.categories.map((c) => ({
      label: categories.find((x) => x.key === c || x.name.toLowerCase() === c.toLowerCase())?.name ?? c,
      clear: () =>
        setFilters((f) => ({
          ...f,
          categories: f.categories.filter((x) => x !== c),
        })),
    })),
    ...filters.brands.map((b) => ({
      label: b,
      clear: () =>
        setFilters((f) => ({ ...f, brands: f.brands.filter((x) => x !== b) })),
    })),
    ...filters.sizes.map((s) => ({
      label: `Size ${s}`,
      clear: () =>
        setFilters((f) => ({ ...f, sizes: f.sizes.filter((x) => x !== s) })),
    })),
    ...filters.colors.map((c) => ({
      label: c,
      clear: () =>
        setFilters((f) => ({ ...f, colors: f.colors.filter((x) => x !== c) })),
    })),
    ...(filters.minPrice || filters.maxPrice
      ? [
        {
          label: `৳${filters.minPrice || 0} – ${filters.maxPrice ? `৳${filters.maxPrice}` : 'any'}`,
          clear: () =>
            setFilters((f) => ({ ...f, minPrice: '', maxPrice: '' })),
        },
      ]
      : []),
    ...(filters.inStock
      ? [
        {
          label: 'In stock',
          clear: () => setFilters((f) => ({ ...f, inStock: false })),
        },
      ]
      : []),
    ...(filters.onSale
      ? [
        {
          label: 'On sale',
          clear: () => setFilters((f) => ({ ...f, onSale: false })),
        },
      ]
      : []),
    ...(filters.minRating
      ? [
        {
          label: filters.minRating === 5 ? '5★' : `${filters.minRating}★ & up`,
          clear: () => setFilters((f) => ({ ...f, minRating: 0 })),
        },
      ]
      : []),
  ], [filters, categories]);

  const title =
    category?.name ??
    collection?.name ??
    brand?.name ??
    (mode === 'search'
      ? `Results for “${suggestion ?? q}”`
      : filters.onSale
        ? 'Sale'
        : 'Shop all');

  const description =
    collection?.description ??
    brand?.description ??
    (category ? category.blurb : undefined);

  const breadcrumbs = useMemo(() => [
    { to: '/', label: 'Home' },
    { to: '/shop', label: 'Shop' },
    ...(category ? [{ to: `/shop?category=${category.key}`, label: category.name }] : []),
    ...(mode === 'collection' && collection ? [{ to: `/collections/${collection.slug}`, label: collection.name }] : []),
    ...(mode === 'brand' && brand ? [{ to: `/brands/${brand.slug}`, label: brand.name }] : []),
    ...(sub ? [{ to: `${pathname}?category=${category?.key || ''}&sub=${encodeURIComponent(sub)}`, label: sub }] : []),
  ], [mode, category, collection, brand, sub, pathname]);

  return {
    filters,
    setFilters,
    sort,
    setSort,
    view,
    setView,
    page,
    setPage,
    pageSize,
    setPageSize,
    totalPages: meta?.totalPages || 1,
    total,
    loading,
    mobileFilters,
    setMobileFilters,
    collection,
    brand,
    category,
    facets,
    results,
    hasBaseProducts,
    activeChips,
    title,
    sub,
    description,
    suggestion,
    q,
    bestsellers,
    breadcrumbs,
  };
}
