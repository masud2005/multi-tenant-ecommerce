'use client';

import React, { createContext, useContext, useMemo, useCallback, useEffect } from 'react';
import { useTenant } from './TenantContext';
import type { CartItem } from '@/types/commerce';
import {
  type User,
  type PlaceOrderInput,
  type StoreContextValue,
  useStoreAuth,
  useStoreCart,
  useStoreWishlist,
  useStoreCatalog,
  useStoreOrders,
  useStoreUI,
} from './store';

// Export types for backward compatibility across the codebase
export type { User, PlaceOrderInput, StoreContextValue };

const StoreContext = createContext<StoreContextValue | null>(null);

export function StoreProvider({ children, storefront = true }: { children: React.ReactNode; storefront?: boolean }) {
  // 1. Authentication & Customer Profile State
  const auth = useStoreAuth();

  // 2. Shopping Cart & Inventory State
  const { tenant } = useTenant();
  const guestCheckout = storefront && (tenant.settings?.flags?.guest ?? tenant.settings?.guestCheckout) === true;
  const cartState = useStoreCart(auth.user, guestCheckout);

  // 3. Wishlist State & Server Persistence
  const wishlistState = useStoreWishlist(auth.user);

  // 4. Product Catalog & Categories State
  const catalog = useStoreCatalog(storefront);

  // 5. Orders, Returns & Reviews State
  const ordersState = useStoreOrders(
    auth.user,
    catalog.products,
    cartState.cart,
    catalog.adjustStock,
    cartState.setCart
  );

  // 6. Comprehensive Logout Handler (clears auth, in-memory cart & wishlist)
  const logout = useCallback(() => {
    auth.logout();
    cartState.setCart([]);
    wishlistState.setWishlist([]);
  }, [auth, cartState, wishlistState]);

  // 7. Modals, Drawers & UI Navigation State
  const ui = useStoreUI();

  // 7b. Keep the products the session refers to loaded (cart, compare,
  //     quick view, recently viewed). The wishlist page loads its own pages.
  //     Nothing else is preloaded.
  const neededProductIds = useMemo(
    () =>
      Array.from(
        new Set([
          ...cartState.cart.map((i) => i.productId),
          ...ui.compare,
          ...ui.recentlyViewed,
          ...(ui.quickViewId ? [ui.quickViewId] : []),
        ]),
      ),
    [cartState.cart, ui.compare, ui.recentlyViewed, ui.quickViewId],
  );
  const { ensureProducts, products: loadedProducts, missingIds } = catalog;
  useEffect(() => {
    void ensureProducts(neededProductIds);
  }, [ensureProducts, neededProductIds]);
  // Loading until every needed product is either loaded or known to be missing
  const isProductsLoading = useMemo(() => {
    if (catalog.isProductsLoading) return true;
    const known = new Set(loadedProducts.flatMap((p) => [p.id, p.slug]));
    return neededProductIds.some((id) => !known.has(id) && !missingIds.has(id));
  }, [catalog.isProductsLoading, loadedProducts, missingIds, neededProductIds]);

  // 8. Unified Context Value Composition
  const value = useMemo<StoreContextValue>(
    () => ({
      // Catalog
      isStoreLoading: catalog.isStoreLoading,
      isProductsLoading,
      ensureProducts: catalog.ensureProducts,
      registerProducts: catalog.registerProducts,
      isCategoriesLoading: catalog.isCategoriesLoading,
      isCollectionsLoading: catalog.isCollectionsLoading,
      products: catalog.products,
      categories: catalog.categories,
      collections: catalog.collections,
      saveProduct: catalog.saveProduct,
      adjustStock: catalog.adjustStock,
      addCategory: catalog.addCategory,
      saveCategory: catalog.saveCategory,
      deleteCategory: catalog.deleteCategory,
      addSubcategory: catalog.addSubcategory,
      removeSubcategory: catalog.removeSubcategory,
      renameSubcategory: catalog.renameSubcategory,

      // Cart
      cart: cartState.cart,
      isCartLoading: cartState.isCartLoading,
      addToCart: cartState.addToCart,
      updateQty: cartState.updateQty,
      changeVariant: cartState.changeVariant,
      removeFromCart: cartState.removeFromCart,
      toggleSaveForLater: cartState.toggleSaveForLater,
      clearCart: cartState.clearCart,

      // Wishlist
      wishlist: wishlistState.wishlist,
      wishlistProducts: wishlistState.wishlistProducts,
      isWishlistLoading: wishlistState.isWishlistLoading,
      wishlistLoadError: wishlistState.wishlistLoadError,
      refreshWishlist: wishlistState.loadWishlistFromBackend,
      toggleWishlist: wishlistState.toggleWishlist,

      // Auth & Customer
      user: auth.user,
      setUser: auth.setUser,
      isAuthLoading: auth.isAuthLoading,
      addresses: auth.addresses,
      isAddressesLoading: auth.isAddressesLoading,
      refreshAddresses: auth.loadAddressesFromBackend,
      customers: auth.customers,
      login: auth.login,
      register: auth.register,
      logout,
      saveAddress: auth.saveAddress,
      deleteAddress: auth.deleteAddress,
      setDefaultAddress: auth.setDefaultAddress,
      toggleCustomerStatus: auth.toggleCustomerStatus,

      // Orders, Returns & Reviews
      orders: ordersState.orders,
      isOrdersLoading: ordersState.isOrdersLoading,
      ordersTotal: ordersState.ordersTotal,
      refreshOrders: ordersState.loadOrdersFromBackend,
      returns: ordersState.returns,
      reviews: ordersState.reviews,
      placeOrder: ordersState.placeOrder,
      setOrderStatus: ordersState.setOrderStatus,
      addOrderNote: ordersState.addOrderNote,
      markCodCollected: ordersState.markCodCollected,
      createReturn: ordersState.createReturn,
      updateReturn: ordersState.updateReturn,
      updateReview: ordersState.updateReview,
      addReview: ordersState.addReview,

      // UI & Modals
      miniCartOpen: ui.miniCartOpen,
      setMiniCartOpen: ui.setMiniCartOpen,
      quickViewId: ui.quickViewId,
      setQuickViewId: ui.setQuickViewId,
      compareOpen: ui.compareOpen,
      setCompareOpen: ui.setCompareOpen,
      searchOpen: ui.searchOpen,
      setSearchOpen: ui.setSearchOpen,
      compare: ui.compare,
      toggleCompare: ui.toggleCompare,
      recentlyViewed: ui.recentlyViewed,
      trackView: ui.trackView,
    }),
    [catalog, isProductsLoading, cartState, wishlistState, auth, ordersState, ui]
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) {
    throw new Error('useStore must be used within StoreProvider');
  }
  return ctx;
}
