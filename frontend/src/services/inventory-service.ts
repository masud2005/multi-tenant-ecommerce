import { apiClient, ApiResponse } from './api-client';

export type StockAdjustmentType = 'ADD' | 'SUBTRACT' | 'SET';

export interface InventoryStats {
  totalVariants: number;
  totalStock: number;
  totalStockValue: number;
  lowStockCount: number;
  outOfStockCount: number;
  /** Units sold as pre-orders that are still waiting for stock */
  preorderedUnits?: number;
}

export interface InventoryProductSummary {
  id: string;
  title: string;
  slug: string;
  price: number;
  salePrice: number | null;
  cost: number | null;
  category?: {
    id: string;
    name: string;
    slug: string;
  } | null;
  brand?: {
    id: string;
    name: string;
    slug: string;
  } | null;
  images?: Array<{
    url: string;
    alt?: string | null;
  }>;
}

export interface InventoryVariantItem {
  id: string;
  sku: string;
  color: string | null;
  size: string | null;
  stock: number;
  reserved: number;
  lowStockThreshold: number | null;
  createdAt: string;
  updatedAt: string;
  product: InventoryProductSummary;
}

export interface InventoryPagination {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasNextPage?: boolean;
  hasPreviousPage?: boolean;
}

export interface InventoryOverviewData {
  stats: InventoryStats;
  pagination: InventoryPagination;
  items: InventoryVariantItem[];
}

export interface QueryInventoryParams {
  search?: string;
  stockStatus?: 'all' | 'low' | 'out';
  category?: string;
  brand?: string;
  page?: number;
  limit?: number;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  tenantId?: string;
}

export interface AdjustStockPayload {
  variantId: string;
  type: StockAdjustmentType;
  quantity: number;
  reason: string;
  ref?: string;
  note?: string;
  tenantId?: string;
}

export interface AdjustStockResponseData {
  variant: InventoryVariantItem;
  movement: {
    id: string;
    tenantId: string;
    variantId: string;
    change: number;
    stockBefore: number;
    stockAfter: number;
    reason: string;
    ref: string | null;
    note: string | null;
    by: string | null;
    createdAt: string;
  };
}

export interface StockMovementItem {
  id: string;
  at: string;
  sku: string;
  product: string;
  change: number;
  stockBefore?: number | null;
  stockAfter?: number | null;
  reason: string;
  by: string;
  ref?: string | null;
  note?: string | null;
  variantId?: string;
}

export interface StockMovementsData {
  items: StockMovementItem[];
  total: number;
  /** Present on servers with paginated movements */
  pagination?: InventoryPagination;
}

export interface QueryStockMovementsParams {
  page?: number;
  limit?: number;
  search?: string;
}

export const inventoryService = {
  /**
   * Get inventory stock overview, statistics, and variants
   */
  async getOverview(
    params?: QueryInventoryParams,
  ): Promise<ApiResponse<InventoryOverviewData>> {
    const query = new URLSearchParams();

    if (params?.search) query.append('search', params.search);
    if (params?.stockStatus && params.stockStatus !== 'all') {
      query.append('stockStatus', params.stockStatus);
    }
    if (params?.category && params.category !== 'all') {
      query.append('category', params.category);
    }
    if (params?.brand && params.brand !== 'all') {
      query.append('brand', params.brand);
    }
    if (params?.page) query.append('page', params.page.toString());
    if (params?.limit) query.append('limit', params.limit.toString());
    if (params?.sortBy) query.append('sortBy', params.sortBy);
    if (params?.sortOrder) query.append('sortOrder', params.sortOrder);
    if (params?.tenantId) query.append('tenantId', params.tenantId);

    const queryString = query.toString();
    const endpoint = queryString ? `/owner/inventory?${queryString}` : '/owner/inventory';

    return await apiClient.get<ApiResponse<InventoryOverviewData>>(endpoint);
  },

  /**
   * Adjust variant stock quantity with audit reason and note
   */
  async adjustStock(
    payload: AdjustStockPayload,
  ): Promise<ApiResponse<AdjustStockResponseData>> {
    return await apiClient.post<ApiResponse<AdjustStockResponseData>>(
      '/owner/inventory/adjust',
      payload,
    );
  },

  /** One page of the stock movement ledger (newest first). */
  async getMovementsPage(
    params: QueryStockMovementsParams = {},
  ): Promise<ApiResponse<StockMovementsData>> {
    const query = new URLSearchParams();
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    if (params.search?.trim()) query.set('search', params.search.trim());
    const qs = query.toString();
    return await apiClient.get<ApiResponse<StockMovementsData>>(
      `/owner/inventory/movements${qs ? `?${qs}` : ''}`,
    );
  },

  /** Every variant matching the filters, walking pages of 100 (for CSV export). */
  async getAllVariants(
    params: Omit<QueryInventoryParams, 'page' | 'limit'> = {},
  ): Promise<InventoryVariantItem[]> {
    const all: InventoryVariantItem[] = [];
    let page = 1;
    let totalPages = 1;
    while (page <= totalPages) {
      const res = await inventoryService.getOverview({ ...params, page, limit: 100 });
      const batch = res?.data?.items;
      if (!Array.isArray(batch)) {
        throw new Error(res?.message || 'Could not load inventory');
      }
      all.push(...batch);
      totalPages = Math.max(1, Number(res?.data?.pagination?.totalPages) || 1);
      if (batch.length === 0) break;
      page += 1;
      if (page > 500) break;
    }
    return all;
  },

  /** Recent stock movement ledger from DB (no mock). */
  async getMovements(
    limit = 100,
  ): Promise<ApiResponse<StockMovementsData>> {
    return await apiClient.get<ApiResponse<StockMovementsData>>(
      `/owner/inventory/movements?limit=${encodeURIComponent(String(limit))}`,
    );
  },
};
