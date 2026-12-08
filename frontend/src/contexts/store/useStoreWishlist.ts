'use client';

import { useState, useEffect, useCallback } from 'react';
import { toast } from 'sonner';
import { wishlistService, type WishlistItemResponse } from '@/services';
import { getAuthToken } from '@/services/auth/auth.storage';
import type { Product } from '@/types/commerce';
import type { User } from './types';

export function mapWishlistProductToDomain(item: WishlistItemResponse): Product {
  const p = item.product;
  const imageUrls = Array.isArray(p.images)
    ? p.images.map((image) => image.url).filter((url) => Boolean(url?.trim()))
    : [];
  const rawVariants = Array.isArray(p.variants) ? p.variants : [];
  const variants = rawVariants.map((variant) => ({
    id: variant.id || '',
    sku: variant.sku || '',
    color: variant.color || '',
    size: variant.size || '',
    price: Number(variant.price),
    salePrice:
      variant.salePrice !== null && variant.salePrice !== undefined
        ? Number(variant.salePrice)
        : undefined,
    stock: Number(variant.stock ?? 0),
    reserved: Number(variant.reserved ?? 0),
    enabled: true,
  }));
  const colors = rawVariants.reduce<Array<{ name: string; hex: string }>>((result, variant) => {
    if (
      variant.color &&
      variant.colorHex &&
      !result.some((color) => color.name === variant.color)
    ) {
      result.push({ name: variant.color, hex: variant.colorHex });
    }
    return result;
  }, []);
  const sizes = Array.isArray(p.availableSizes)
    ? p.availableSizes
    : variants.map((variant) => variant.size).filter(Boolean);
  const rawStatus = p.status?.toLowerCase();
  const status =
    rawStatus === 'published' || rawStatus === 'archived' ? rawStatus : 'draft';

  return {
    id: p.id,
    slug: p.slug,
    title: p.title,
    brand: typeof p.brand === 'object' ? p.brand?.name || '' : p.brand || '',
    category: p.category?.slug || p.category?.name || '',
    subcategory: p.subcategory?.name || '',
    collections: [],
    tags: [],
    images: imageUrls,
    price: Number(p.price),
    salePrice:
      p.salePrice !== null && p.salePrice !== undefined ? Number(p.salePrice) : undefined,
    cost: 0,
    rating: Number(p.rating),
    reviewCount: Number(p.reviewCount),
    sold: 0,
    createdAt: p.createdAt || '',
    status,
    shortDescription: p.shortDescription || '',
    description: p.description || '',
    colors,
    sizes,
    variants,
    specs: [],
    weightGrams: 0,
    preorder: Boolean(p.preorder),
    isNew: Boolean(p.isNew),
    isBestseller: Boolean(p.isBestseller),
    barcode: p.barcode || '',
  };
}

export function useStoreWishlist(user: User | null) {
  const [wishlist, setWishlist] = useState<string[]>([]);
  const [wishlistProducts, setWishlistProducts] = useState<Product[]>([]);
  const [isWishlistLoading, setIsWishlistLoading] = useState(false);
  const [wishlistLoadError, setWishlistLoadError] = useState(false);

  // Always fresh fetch function from backend database
  const loadWishlistFromBackend = useCallback(async () => {
    const token = getAuthToken();
    if (!token || !user?.id) {
      setWishlist([]);
      setWishlistProducts([]);
      setWishlistLoadError(false);
      return;
    }

    setIsWishlistLoading(true);
    setWishlistLoadError(false);
    try {
      // All wished ids (hearts) + the first page of items (previews)
      const [res, idsRes] = await Promise.all([
        wishlistService.getWishlist({ page: 1, limit: 20 }),
        wishlistService.getWishlistIds().catch(() => null),
      ]);
      if (!Array.isArray(res?.data)) {
        throw new Error('Wishlist response did not contain an item list');
      }
      const dbWishlistIds = Array.isArray(idsRes?.data)
        ? idsRes.data
        : (res.data.map((item) => item.product?.id).filter(Boolean) as string[]);
      const dbProducts = res.data
        .filter((item) => item.product?.id)
        .map((item) => mapWishlistProductToDomain(item));

      setWishlist(dbWishlistIds);
      setWishlistProducts(dbProducts);
    } catch (err) {
      console.error('Failed to load wishlist from server:', err);
      setWishlist([]);
      setWishlistProducts([]);
      setWishlistLoadError(true);
    } finally {
      setIsWishlistLoading(false);
    }
  }, [user?.id]);

  // Sync wishlist from backend database whenever authenticated customer changes, logs in, or logs out
  useEffect(() => {
    if (user?.id) {
      loadWishlistFromBackend();
    } else {
      // User is logged out: clear wishlist state
      setWishlist([]);
      setWishlistProducts([]);
    }
  }, [user?.id, loadWishlistFromBackend]);

  const toggleWishlist = useCallback(
    (productId: string) => {
      if (!productId) return;

      if (!user?.id) {
        toast.error('Please log in to save items to your wishlist.');
        if (typeof window !== 'undefined') {
          const currentPath = window.location.pathname + window.location.search;
          window.location.href = `/login?next=${encodeURIComponent(currentPath || '/')}`;
        }
        return;
      }

      const isCurrentlyWished = wishlist.includes(productId);

      // 1. Optimistic UI update
      setWishlist((prev) =>
        isCurrentlyWished ? prev.filter((x) => x !== productId) : [...prev, productId]
      );
      if (isCurrentlyWished) {
        setWishlistProducts((prev) => prev.filter((p) => p.id !== productId));
      }

      // 2. Persist to backend database for this user
      wishlistService
        .toggleWishlist(productId)
        .then(() => {
          // Re-sync with backend to get latest product data
          loadWishlistFromBackend();
        })
        .catch((err) => {
          console.error('Failed to sync wishlist with server:', err);
          toast.error('Failed to update wishlist');
          // Revert on failure
          loadWishlistFromBackend();
        });
    },
    [user?.id, wishlist, loadWishlistFromBackend]
  );

  return {
    wishlist,
    wishlistProducts,
    isWishlistLoading,
    wishlistLoadError,
    loadWishlistFromBackend,
    setWishlist,
    toggleWishlist,
  };
}
