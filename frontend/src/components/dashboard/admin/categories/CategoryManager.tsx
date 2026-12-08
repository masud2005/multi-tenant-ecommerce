'use client';

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { Plus, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useStore } from '@/contexts/StoreContext';
import { PageHeader } from '@/components/dashboard/shared/PageHeader';
import { Button } from '@/components/ui/button';
import { CategoryTree } from './CategoryTree';
import { CategoryDetailPanel } from './CategoryDetailPanel';
import { categoryService } from '@/services/category-service';
import { useReorderSaver } from '@/hooks/useReorderSaver';
import { applySubsetOrder } from '@/lib/reorder';
import type { CategoryItemData } from '@/types/commerce';
import type { Product } from '@/types/product';

interface CategoryManagerProps {
  initialCategories?: CategoryItemData[];
  products?: Product[];
}

export function CategoryManager({ initialCategories = [], products = [] }: CategoryManagerProps) {
  const store = useStore();
  const [categoriesFromDb, setCategoriesFromDb] = useState<CategoryItemData[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const fetchCategories = useCallback(async () => {
    try {
      setIsLoading(true);
      const [res] = await Promise.allSettled([categoryService.getCategories()]);

      if (res.status === 'fulfilled' && res.value?.data && Array.isArray(res.value.data)) {
        // Map backend categories (top-level categories with subcategories from children)
        const topLevel = res.value.data.filter((c) => !c.parentId);
        const mapped: CategoryItemData[] = (topLevel.length > 0 ? topLevel : res.value.data).map((c) => {
          // Backend returns children in their manual (drag & drop) order
          const children = Array.isArray(c.children) && c.children.length > 0
            ? c.children
            : res.value.data.filter((other) => other.parentId === c.id);
          const subs: string[] = children.map((ch) => ch.name);
          const subKeys: string[] = children.map((ch) => ch.slug || ch.id);

          return {
            key: c.slug || c.id,
            name: c.name,
            image: c.image || '',
            blurb: c.description || '',
            subcategories: subs,
            subcategoryKeys: subKeys,
            productCount: c.productCount ?? 0,
            subcategoryCounts: Object.fromEntries(
              children.map((ch) => [ch.name.toLowerCase(), ch.productCount ?? 0]),
            ),
            parentKey: c.parentId || undefined,
            status: c.status === 'draft' || c.status === 'hidden' || c.status === 'published'
              ? c.status
              : 'published',
          };
        });

        setCategoriesFromDb(mapped);
      } else {
        setCategoriesFromDb([]);
      }

    } catch (err) {
      console.error('Failed to fetch categories from DB:', err);
      setCategoriesFromDb([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCategories();
  }, [fetchCategories]);

  const categoriesList = useMemo(() => {
    if (categoriesFromDb !== null && categoriesFromDb.length > 0) {
      return categoriesFromDb;
    }
    if (store?.categories && store.categories.length > 0) {
      return store.categories;
    }
    if (initialCategories && initialCategories.length > 0) {
      return initialCategories;
    }
    return categoriesFromDb !== null ? categoriesFromDb : [];
  }, [categoriesFromDb, store?.categories, initialCategories]);

  const productsList = useMemo(() => {
    if (store?.products && store.products.length > 0) return store.products;
    return products;
  }, [store?.products, products]);

  const [openKeys, setOpenKeys] = useState<string[]>([]);
  const [activeKey, setActiveKey] = useState<string>('');
  const [activeSubcategory, setActiveSubcategory] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<'tree' | 'detail'>('tree');

  // Sync activeKey when categories are loaded
  useEffect(() => {
    if (categoriesList.length > 0) {
      if (!activeKey || !categoriesList.some((c) => c.key === activeKey)) {
        setActiveKey(categoriesList[0].key);
        setActiveSubcategory(null);
      }
    } else {
      setActiveKey('');
      setActiveSubcategory(null);
    }
  }, [categoriesList, activeKey]);

  const activeCategory = useMemo(() => {
    return (
      categoriesList.find((c) => c.key === activeKey) ||
      categoriesList[0] || {
        key: 'default',
        name: 'Default',
        image: '',
        blurb: '',
        subcategories: [],
      }
    );
  }, [categoriesList, activeKey]);

  // If active subcategory is deleted or no longer belongs to active category
  useEffect(() => {
    if (
      activeSubcategory &&
      activeCategory &&
      !activeCategory.subcategories.includes(activeSubcategory)
    ) {
      setActiveSubcategory(null);
    }
  }, [activeCategory, activeSubcategory]);

  const getProductCount = (categoryKey: string, subcategory?: string) => {
    // Database categories carry live counts from the backend
    const fromDb = categoriesFromDb?.find((c) => c.key === categoryKey);
    if (fromDb && fromDb.productCount !== undefined) {
      if (!subcategory) return fromDb.productCount;
      return fromDb.subcategoryCounts?.[subcategory.toLowerCase()] ?? 0;
    }

    // Fallback (no database categories): count the store's local products
    const catNorm = categoryKey.toLowerCase();
    const matchedCategory = categoriesList.find((c) => c.key === categoryKey);
    const catNameNorm = matchedCategory?.name.toLowerCase();

    return productsList.filter((p) => {
      const pCat = (p.category || '').toLowerCase();
      const matchesCategory = pCat === catNorm || (catNameNorm && pCat === catNameNorm);
      if (!matchesCategory) return false;
      if (!subcategory) return true;
      return (p.subcategory || '').toLowerCase() === subcategory.toLowerCase();
    }).length;
  };

  // Drag & drop ordering. Only for data loaded from the database.
  const canReorder = categoriesFromDb !== null && categoriesFromDb.length > 0;
  const { saveOrder, isSaving: isSavingOrder } = useReorderSaver({
    save: categoryService.reorderCategories,
    onError: fetchCategories,
    label: 'Category',
  });

  const handleReorderCategories = (orderedKeys: string[]) => {
    setCategoriesFromDb((prev) =>
      prev ? applySubsetOrder(prev, orderedKeys, (c) => c.key) : prev
    );
    saveOrder(orderedKeys);
  };

  const handleReorderSubcategories = (parentKey: string, orderedNames: string[]) => {
    const parent = categoriesFromDb?.find((c) => c.key === parentKey);
    if (!parent) return;
    const keyByName = new Map(
      parent.subcategories.map((name, i) => [name, parent.subcategoryKeys?.[i] ?? name])
    );
    const orderedKeys = orderedNames.map((name) => keyByName.get(name) ?? name);

    setCategoriesFromDb((prev) =>
      prev
        ? prev.map((c) =>
            c.key === parentKey
              ? {
                  ...c,
                  subcategories: orderedNames,
                  subcategoryKeys: orderedKeys,
                }
              : c
          )
        : prev
    );
    saveOrder(orderedKeys);
  };

  const handleToggleKey = (key: string) => {
    setOpenKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleSelectCategory = (key: string) => {
    setActiveKey(key);
    setActiveSubcategory(null);
    if (!openKeys.includes(key)) {
      setOpenKeys((prev) => [...prev, key]);
    }
    setMobileTab('detail');
  };

  const handleSelectSubcategory = (categoryKey: string, subcategory: string | null) => {
    setActiveKey(categoryKey);
    setActiveSubcategory(subcategory);
    if (!openKeys.includes(categoryKey)) {
      setOpenKeys((prev) => [...prev, categoryKey]);
    }
    setMobileTab('detail');
  };

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="Categories"
        description="Hierarchical categories power navigation, filters, product tagging and breadcrumbs."
        actions={
          <Button
            variant="primary"
            size="sm"
            href="/admin/categories/new"
            className="cursor-pointer"
          >
            <Plus className="h-4 w-4" aria-hidden />
            <span>Add category</span>
          </Button>
        }
      />

      {isLoading && categoriesFromDb === null ? (
        <div className="flex h-64 items-center justify-center rounded-lg border border-line bg-surface">
          <div className="flex items-center gap-2 text-sm text-ink-muted">
            <Loader2 className="h-5 w-5 animate-spin text-clay" />
            <span>Loading categories...</span>
          </div>
        </div>
      ) : categoriesList.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line p-12 text-center bg-surface">
          <p className="text-base font-medium text-ink">No categories found</p>
          <p className="mt-1 text-sm text-ink-muted">
            Get started by creating your first category for your store.
          </p>
          <div className="mt-4">
            <Button
              variant="primary"
              size="sm"
              href="/admin/categories/new"
              className="cursor-pointer"
            >
              <Plus className="h-4 w-4 mr-1.5" />
              <span>Add your first category</span>
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Mobile Tab Switcher (< lg) */}
          <div className="flex items-center rounded-lg border border-line bg-surface p-1 lg:hidden">
            <button
              type="button"
              onClick={() => setMobileTab('tree')}
              className={cn(
                'flex-1 rounded-md py-1.5 text-xs font-medium transition-all text-center cursor-pointer',
                mobileTab === 'tree'
                  ? 'bg-ink text-canvas shadow-xs font-semibold'
                  : 'text-ink-muted hover:text-ink'
              )}
            >
              Category Tree ({categoriesList.length})
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('detail')}
              className={cn(
                'flex-1 rounded-md py-1.5 text-xs font-medium transition-all text-center cursor-pointer truncate px-2',
                mobileTab === 'detail'
                  ? 'bg-ink text-canvas shadow-xs font-semibold'
                  : 'text-ink-muted hover:text-ink'
              )}
            >
              Details: {activeCategory.name}
            </button>
          </div>

          <div className="grid gap-6 lg:grid-cols-[320px_1fr] items-start">
            {/* Left column: Tree navigation */}
            <div className={cn('lg:sticky lg:top-6', mobileTab === 'detail' && 'hidden lg:block')}>
              <CategoryTree
                categories={categoriesList}
                activeKey={activeKey}
                onSelectCategory={handleSelectCategory}
                activeSubcategory={activeSubcategory}
                onSelectSubcategory={handleSelectSubcategory}
                openKeys={openKeys}
                onToggleKey={handleToggleKey}
                getProductCount={getProductCount}
                className="h-full lg:min-h-[520px]"
                reorderable={canReorder}
                isSavingOrder={isSavingOrder}
                onReorderCategories={handleReorderCategories}
                onReorderSubcategories={handleReorderSubcategories}
              />
            </div>

            {/* Right column: Category / Subcategory Detail Panel */}
            <div className={cn('w-full space-y-6', mobileTab === 'tree' && 'hidden lg:block')}>
              {mobileTab === 'detail' && (
                <div className="flex items-center lg:hidden">
                  <button
                    type="button"
                    onClick={() => setMobileTab('tree')}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-clay hover:underline cursor-pointer"
                  >
                    ← Back to Category Tree
                  </button>
                </div>
              )}
              <CategoryDetailPanel
                key={`${activeCategory.key}-${activeSubcategory || 'main'}`}
                category={activeCategory}
                activeSubcategory={activeSubcategory}
                onSelectSubcategory={setActiveSubcategory}
                onSelectCategory={handleSelectCategory}
                allCategories={categoriesList}
                productCount={getProductCount(
                  activeCategory.key,
                  activeSubcategory || undefined
                )}
                getProductCount={getProductCount}
                onRefresh={fetchCategories}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
