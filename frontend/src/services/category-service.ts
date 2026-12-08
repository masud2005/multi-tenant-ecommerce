// Category management service communicating with owner category endpoints
import { apiClient } from './api-client';
import type {
  ApiResponse,
  CategoryResponseData,
  CreateCategoryPayload,
  UpdateCategoryPayload,
} from '@/types';

export type { CategoryResponseData, CreateCategoryPayload, UpdateCategoryPayload };

export const categoryService = {
  // Create a new category or subcategory
  async createCategory(
    payload: CreateCategoryPayload | FormData,
  ): Promise<ApiResponse<CategoryResponseData>> {
    return await apiClient.post<ApiResponse<CategoryResponseData>>(
      '/owner/categories',
      payload,
    );
  },

  // Update an existing category
  async updateCategory(
    idOrSlug: string,
    payload: UpdateCategoryPayload | FormData,
  ): Promise<ApiResponse<CategoryResponseData>> {
    return await apiClient.patch<ApiResponse<CategoryResponseData>>(
      `/owner/categories/${idOrSlug}`,
      payload,
    );
  },

  // Get all categories for tenant
  async getCategories(storefront = false): Promise<ApiResponse<CategoryResponseData[]>> {
    return apiClient.get<ApiResponse<CategoryResponseData[]>>(storefront ? '/customer/catalog/categories' : '/owner/categories');
  },

  // Get single category details
  async getCategoryBySlugOrId(
    idOrSlug: string,
    storefront = false,
  ): Promise<ApiResponse<CategoryResponseData>> {
    return apiClient.get<ApiResponse<CategoryResponseData>>(`${storefront ? '/customer/catalog/categories' : '/owner/categories'}/${encodeURIComponent(idOrSlug)}`);
  },

  // Delete a category
  async deleteCategory(
    idOrSlug: string,
  ): Promise<ApiResponse<null>> {
    return await apiClient.delete<ApiResponse<null>>(`/owner/categories/${idOrSlug}`);
  },

  // Save drag & drop order of sibling categories (same parent), ids or slugs top to bottom
  async reorderCategories(ids: string[]): Promise<ApiResponse<{ updated: number }>> {
    return await apiClient.patch<ApiResponse<{ updated: number }>>(
      '/owner/categories/reorder',
      { ids },
    );
  },
};
