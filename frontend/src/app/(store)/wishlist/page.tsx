'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { HeartIcon, TrendingDownIcon, Loader2Icon } from 'lucide-react';
import { useStore } from '@/contexts/StoreContext';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/EmptyState';
import { productPrice, productStock, available } from '@/utils/pricing';
import { formatBDT } from '@/utils/format';
import type { Product } from '@/types/commerce';
import { Pagination } from '@/components/ui/Pagination';
import { wishlistService } from '@/services/wishlist-service';
import { mapWishlistProductToDomain } from '@/contexts/store/useStoreWishlist';

const PAGE_SIZE = 24;

export default function WishlistPage() {
  const {
    user,
    wishlist,
    isWishlistLoading: isIdsLoading,
    refreshWishlist,
    toggleWishlist,
    addToCart,
    setMiniCartOpen,
    setQuickViewId,
  } = useStore();

  // Always trigger a fresh fetch from the backend database when entering the wishlist page
  useEffect(() => {
    if (refreshWishlist && user?.id) {
      refreshWishlist();
    }
  }, [refreshWishlist, user?.id]);

  // Saved items, one server page at a time. Refetches when the wishlist changes
  // (e.g. an item is removed) so pages and totals stay exact.
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Product[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [isPageLoading, setIsPageLoading] = useState(true);
  const [wishlistLoadError, setWishlistLoadError] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const requestId = useRef(0);
  const wishlistKey = wishlist.join(',');

  useEffect(() => {
    if (!user?.id) return;
    const id = ++requestId.current;
    setIsPageLoading(true);
    wishlistService
      .getWishlist({ page, limit: PAGE_SIZE })
      .then((res) => {
        if (id !== requestId.current) return;
        if (!Array.isArray(res?.data)) throw new Error('Invalid wishlist response');
        const pages = res.meta?.totalPages ?? 1;
        // Removed the last item of the last page: go back one page
        if (res.data.length === 0 && page > 1 && pages < page) {
          setPage(Math.max(1, pages));
          return;
        }
        setItems(res.data.filter((item) => item.product?.id).map(mapWishlistProductToDomain));
        setTotal(res.meta?.total ?? res.data.length);
        setTotalPages(pages);
        setWishlistLoadError(false);
        setIsPageLoading(false);
      })
      .catch(() => {
        if (id !== requestId.current) return;
        setWishlistLoadError(true);
        setIsPageLoading(false);
      });
  }, [user?.id, page, wishlistKey, reloadTick]);

  const isWishlistLoading = isIdsLoading || isPageLoading;

  const moveToBag = (id: string) => {
    if (!user) {
      toast.error('Please log in to add items to your cart.');
      if (typeof window !== 'undefined') {
        window.location.href = '/login?next=/wishlist';
      }
      return;
    }
    const p = items.find((x) => x.id === id);
    if (!p) return;

    if (p.sizes && p.sizes.length > 1) {
      setQuickViewId(p.id);
      return;
    }
    const variant =
      p.variants.find((candidate) => available(candidate) > 0) ||
      (p.preorder ? p.variants.find((candidate) => candidate.enabled && candidate.id) : undefined);
    if (!variant?.id) {
      toast.error('This item is currently unavailable for purchase.');
      return;
    }
    addToCart(p.id, variant.id);
    toggleWishlist(p.id);
    toast.success('Moved to bag');
    setMiniCartOpen(true);
  };

  if (!user) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 text-center">
        <EmptyState
          icon={HeartIcon}
          title="Sign in to view your Wishlist"
          description="Save and manage pieces you love across all your devices."
          action={<Button href="/login?next=/wishlist">Sign in to your account</Button>}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-4xl">Wishlist</h1>
          <p className="mt-1 text-sm text-ink-muted">
            {wishlistLoadError
              ? 'Wishlist data could not be loaded.'
              : `${total} saved ${total === 1 ? 'piece' : 'pieces'}`}
          </p>
        </div>
        {isWishlistLoading && (
          <div className="flex items-center gap-2 text-xs text-ink-muted">
            <Loader2Icon className="h-4 w-4 animate-spin text-clay" />
            <span>Updating...</span>
          </div>
        )}
      </div>

      {isWishlistLoading && items.length === 0 ? (
        <div className="py-24 text-center">
          <Loader2Icon className="mx-auto h-8 w-8 animate-spin text-clay" />
          <p className="mt-3 text-sm text-ink-muted">Loading your saved pieces...</p>
        </div>
      ) : wishlistLoadError ? (
        <EmptyState
          icon={HeartIcon}
          title="Wishlist unavailable"
          description="We could not load your saved items. Try again."
          action={
            <Button
              onClick={() => {
                void refreshWishlist?.();
                setReloadTick((t) => t + 1);
              }}
            >
              Try again
            </Button>
          }
        />
      ) : items.length === 0 ? (
        <EmptyState
          icon={HeartIcon}
          title="Nothing saved yet"
          description="Tap the heart on any piece to save it here."
          action={<Button href="/shop">Discover pieces</Button>}
        />
      ) : (
        <ul className="mt-8 grid grid-cols-2 gap-x-4 gap-y-10 md:grid-cols-3 lg:grid-cols-4">
          {items.map((p) => {
            const stock = productStock(p);
            const imageSrc = p.images?.[0];
            const hasVariants = p.variants.length > 0;
            const canPurchase =
              hasVariants && (stock > 0 || p.preorder === true);
            return (
              <li key={p.id} className="flex flex-col">
                <Link
                  href={`/products/${p.slug}`}
                  className="relative block overflow-hidden rounded-md bg-subtle"
                >
                  {imageSrc && (
                    <img
                      src={imageSrc}
                      alt={p.title}
                      className="aspect-[3/4] w-full object-cover transition-transform duration-300 hover:scale-105"
                    />
                  )}
                  {p.salePrice && (
                    <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded bg-clay px-2 py-0.5 text-xs font-semibold text-white">
                      <TrendingDownIcon className="h-3 w-3" aria-hidden /> Price dropped
                    </span>
                  )}
                </Link>
                <p className="mt-3 text-sm font-medium">{p.title}</p>
                <p className="mt-0.5 flex items-baseline gap-2 text-sm">
                  <span className="font-semibold">{formatBDT(productPrice(p))}</span>
                  {p.salePrice && (
                    <span className="text-xs text-ink-muted line-through">
                      {formatBDT(p.price)}
                    </span>
                  )}
                </p>
                <p
                  className={`mt-1 text-xs ${
                    !hasVariants
                      ? 'text-ink-muted'
                      : stock === 0 && !p.preorder
                      ? 'text-danger'
                      : stock === 0
                      ? 'text-info'
                      : stock <= 5
                      ? 'text-warning'
                      : 'text-success'
                  }`}
                >
                  {!hasVariants
                    ? 'Availability unavailable'
                    : stock === 0 && p.preorder
                    ? 'Available for pre-order'
                    : stock === 0
                    ? 'Sold out'
                    : stock <= 5
                    ? `Low stock — ${stock} left`
                    : 'In stock'}
                </p>
                <div className="mt-auto flex gap-2 pt-3">
                  <Button
                    size="sm"
                    className="flex-1"
                    onClick={() => moveToBag(p.id)}
                    disabled={!canPurchase}
                  >
                    {canPurchase ? 'Move to bag' : 'Unavailable'}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => toggleWishlist(p.id)}
                  >
                    Remove
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {!wishlistLoadError && (
        <Pagination
          currentPage={page}
          totalPages={totalPages}
          totalItems={total}
          pageSize={PAGE_SIZE}
          itemLabel="saved pieces"
          onPageChange={(p) => {
            setPage(p);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      )}
    </div>
  );
}
