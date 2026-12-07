// Customer Cart Service - Communicates with /cart endpoints
import { apiClient } from './api-client';
import type { ApiResponse } from '@/types';

export interface CartItemProductData {
  id: string;
  title: string;
  slug: string;
  price: string | number;
  salePrice?: string | number | null;
  preorder?: boolean;
  images: { url: string; alt?: string }[];
}

export interface CartItemVariantData {
  id: string;
  sku: string;
  color: string;
  colorHex?: string;
  size: string;
  price: string | number;
  salePrice?: string | number | null;
  stock: number;
  reserved: number;
  enabled: boolean;
}

export interface BackendCartItem {
  id: string;
  cartId: string;
  productId: string;
  variantId: string;
  qty: number;
  savedForLater: boolean;
  unitPrice: number;
  lineTotal: number;
  availableStock: number;
  isOutOfStock: boolean;
  isLimitedStock: boolean;
  product: CartItemProductData;
  variant: CartItemVariantData;
  createdAt: string;
  updatedAt: string;
}

export interface BackendCartResponse {
  id: string;
  tenantId: string;
  customerId: string | null;
  sessionToken: string;
  subtotal: number;
  totalItemsCount: number;
  items: BackendCartItem[];
  createdAt: string;
  updatedAt: string;
}

export interface AddToCartPayload {
  productId: string;
  variantId: string;
  qty?: number;
  sessionToken?: string;
  tenantId?: string;
}

export const cartService = {
  getCart() {
    return apiClient.get<ApiResponse<BackendCartResponse>>('/cart');
  },

  addToCart(payload: AddToCartPayload) {
    return apiClient.post<ApiResponse<BackendCartResponse>>('/cart/items', payload);
  },

  updateItem(itemIdOrVariantId: string, changes: { qty?: number; savedForLater?: boolean; variantId?: string }) {
    return apiClient.patch<ApiResponse<BackendCartResponse>>(
      '/cart/items/' + encodeURIComponent(itemIdOrVariantId),
      changes,
    );
  },

  removeItem(itemIdOrVariantId: string) {
    return apiClient.delete<ApiResponse<BackendCartResponse>>(
      '/cart/items/' + encodeURIComponent(itemIdOrVariantId),
    );
  },
};
