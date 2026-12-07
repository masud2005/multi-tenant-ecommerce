'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { toast } from 'sonner';
import type { CartItem } from '@/types/commerce';
import { cartService, type BackendCartResponse } from '@/services/cart-service';
import { asApiError } from '@/lib/api-error';
import type { User } from './types';

function mapCart(data: BackendCartResponse): CartItem[] {
  return data.items.map((item) => ({
    key: item.id,
    productId: item.productId,
    variantId: item.variantId,
    qty: item.qty,
    savedForLater: item.savedForLater,
  }));
}

export function useStoreCart(user?: User | null, guestCheckout = false) {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [isCartLoading, setIsCartLoading] = useState(true);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const generation = useRef(0);
  const userId = user?.id || (guestCheckout ? 'guest' : undefined);

  useEffect(() => {
    const current = ++generation.current;
    setCart([]);
    setIsCartLoading(Boolean(userId));
    if (!userId) return;

    queue.current = cartService.getCart().then((response) => {
      if (generation.current === current && response.data) setCart(mapCart(response.data));
    }).catch((error) => {
      if (generation.current === current) console.warn('Could not load cart:', error);
    }).finally(() => {
      if (generation.current === current) setIsCartLoading(false);
    });

    return () => { generation.current++; };
  }, [userId]);

  const mutate = useCallback((request: () => ReturnType<typeof cartService.getCart>) => {
    if (!userId) return;
    const current = generation.current;
    queue.current = queue.current.then(async () => {
      if (generation.current !== current) return;
      try {
        const response = await request();
        if (generation.current === current && response.data) setCart(mapCart(response.data));
      } catch (error) {
        if (generation.current === current) {
          toast.error(asApiError(error).message || 'Could not update your cart.');
        }
      }
    });
  }, [userId]);

  const addToCart = useCallback((productId: string, variantId: string, qty = 1) => {
    if (!userId) {
      toast.error('Please log in to add items to your cart.');
      const next = window.location.pathname + window.location.search;
      window.location.href = '/login?next=' + encodeURIComponent(next);
      return;
    }
    mutate(() => cartService.addToCart({ productId, variantId, qty }));
  }, [userId, mutate]);

  const updateQty = useCallback((key: string, qty: number) => {
    mutate(() => cartService.updateItem(key, { qty: Math.max(1, qty) }));
  }, [mutate]);

  const changeVariant = useCallback((key: string, variantId: string) => {
    mutate(() => cartService.updateItem(key, { variantId }));
  }, [mutate]);

  const removeFromCart = useCallback((key: string) => {
    mutate(() => cartService.removeItem(key));
  }, [mutate]);

  const toggleSaveForLater = useCallback((key: string) => {
    const item = cart.find((entry) => entry.key === key);
    if (item) mutate(() => cartService.updateItem(key, { savedForLater: !item.savedForLater }));
  }, [cart, mutate]);

  const clearCart = useCallback(() => {
    setCart((previous) => previous.filter((item) => item.savedForLater));
  }, []);

  return { cart, isCartLoading, setCart, addToCart, updateQty, changeVariant, removeFromCart, toggleSaveForLater, clearCart };
}
