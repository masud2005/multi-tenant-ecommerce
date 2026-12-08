// Customer Wishlist Service - Communicates with /wishlist backend endpoints
import { apiClient } from './api-client';
import type { ApiResponse, PaginatedMeta } from '@/types';

export interface WishlistProductImage {
  id: string;
  url: string;
  alt?: string;
  isCover: boolean;
}

export interface WishlistProductData {
  id: string;
  title: string;
  slug: string;
  status?: string;
  createdAt?: string;
  shortDescription?: string;
  description?: string | null;
  price: number;
  salePrice: number | null;
  preorder: boolean;
  isNew: boolean;
  isBestseller: boolean;
  rating: number;
  reviewCount: number;
  totalStock: number;
  inStock: boolean;
  category?: { id: string; name: string; slug: string };
  subcategory?: { name?: string };
  barcode?: string;
  brand?: { id: string; name: string; slug: string };
  images: WishlistProductImage[];
  coverImage: string | null;
  variantsCount: number;
  variants?: Array<{
    id?: string;
    sku?: string;
    color?: string;
    colorHex?: string | null;
    size?: string;
    price?: number | string;
    salePrice?: number | string | null;
    stock?: number | string;
    reserved?: number | string;
  }>;
  availableSizes: string[];
  availableColors: string[];
}

export interface WishlistItemResponse {
  wishlistItemId: string;
  savedAt: string;
  product: WishlistProductData;
}

export interface ToggleWishlistResponse {
  wished: boolean;
  productId: string;
  wishlistItemId?: string;
}

export interface QueryWishlistParams {
  tenantId?: string;
  page?: number;
  limit?: number;
}

export const wishlistService = {
  /**
   * Fetch current authenticated user's wishlist items
   */
  async getWishlist(
    params?: QueryWishlistParams,
  ): Promise<ApiResponse<WishlistItemResponse[]> & { meta?: PaginatedMeta }> {
    const query = new URLSearchParams();
    if (params?.page) query.append('page', String(params.page));
    if (params?.limit) query.append('limit', String(params.limit));
    if (params?.tenantId) query.append('tenantId', params.tenantId);

    const queryString = query.toString();
    const endpoint = queryString ? `/wishlist?${queryString}` : '/wishlist';

    return await apiClient.get<ApiResponse<WishlistItemResponse[]> & { meta?: PaginatedMeta }>(
      endpoint,
    );
  },

  /**
   * Every product id in the wishlist (for heart icons); the items themselves are paginated
   */
  async getWishlistIds(tenantId?: string): Promise<ApiResponse<string[]>> {
    const qs = tenantId ? `?tenantId=${encodeURIComponent(tenantId)}` : '';
    return await apiClient.get<ApiResponse<string[]>>(`/wishlist/ids${qs}`);
  },

  /**
   * Toggle a product in customer's wishlist (Add if not present, delete if present)
   */
  async toggleWishlist(
    productId: string,
    tenantId?: string,
  ): Promise<ApiResponse<ToggleWishlistResponse>> {
    return await apiClient.post<ApiResponse<ToggleWishlistResponse>>('/wishlist/toggle', {
      productId,
      tenantId,
    });
  },

  /**
   * Directly remove a product from customer's wishlist
   */
  async removeFromWishlist(
    productId: string,
    tenantId?: string,
  ): Promise<ApiResponse<null>> {
    const endpoint = tenantId ? `/wishlist/${productId}?tenantId=${tenantId}` : `/wishlist/${productId}`;
    return await apiClient.delete<ApiResponse<null>>(endpoint);
  },

  /**
   * Sync and merge guest wishlist product IDs with user's backend database wishlist upon login
   */
  async syncWishlist(
    productIds: string[],
    tenantId?: string,
  ): Promise<ApiResponse<WishlistItemResponse[]>> {
    return await apiClient.post<ApiResponse<WishlistItemResponse[]>>('/wishlist/sync', {
      productIds,
      tenantId,
    });
  },
};
