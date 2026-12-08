import { apiClient, ApiResponse } from './api-client';
import type {
  Product,
  ProductStatus,
  CreateProductPayload,
  ProductResponseData,
  PaginatedMeta,
} from '@/types';

interface BackendProductImage {
  url?: string;
  order?: number;
}

interface BackendProductVariant {
  id?: string;
  sku?: string;
  color?: string;
  colorHex?: string | null;
  size?: string;
  price?: number | string;
  salePrice?: number | string | null;
  stock?: number | string;
  reserved?: number | string;
  enabled?: boolean;
}

interface BackendProduct {
  id: string;
  slug?: string;
  title?: string;
  images?: BackendProductImage[];
  variants?: BackendProductVariant[];
  specs?: Record<string, string | number | boolean | null> | null;
  collections?: Array<{ collection?: { slug?: string }; collectionId?: string }>;
  status?: string;
  brand?: { name?: string; order?: number } | null;
  category?: { slug?: string } | null;
  categoryId?: string;
  subcategory?: { name?: string; slug?: string } | null;
  tags?: string[];
  price?: number | string;
  salePrice?: number | string | null;
  cost?: number | string;
  rating?: number | string;
  reviewCount?: number | string;
  sold?: number | string;
  createdAt?: string;
  shortDescription?: string | null;
  description?: string | null;
  isNew?: boolean;
  isBestseller?: boolean;
  preorder?: boolean;
  preorderNote?: string | null;
  weightGrams?: number | string;
  barcode?: string | null;
}

/**
 * Adapter helper to transform backend Product response into frontend domain model
 */
export function mapBackendProductToFrontend(item: BackendProduct): Product {
  const images =
    item.images && item.images.length > 0
      ? item.images
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
          .map((img) => img.url)
          .filter((url): url is string => Boolean(url?.trim()))
      : [];

  const variants = (item.variants || []).map((v) => ({
    id: v.id || '',
    sku: v.sku || '',
    color: v.color || '',
    size: v.size || '',
    price: Number(v.price),
    salePrice: v.salePrice !== null && v.salePrice !== undefined ? Number(v.salePrice) : undefined,
    stock: Number(v.stock || 0),
    reserved: Number(v.reserved || 0),
    enabled: v.enabled ?? true,
  }));

  // Extract unique colors and sizes from variants
  const colorsMap = new Map<string, string>();
  const sizesSet = new Set<string>();
  (item.variants || []).forEach((v) => {
    if (v.color && v.colorHex) colorsMap.set(v.color, v.colorHex);
    if (v.size) sizesSet.add(v.size);
  });
  const colors = Array.from(colorsMap.entries()).map(([name, hex]) => ({
    name,
    hex,
  }));
  const sizes = Array.from(sizesSet);

  // Specs object to array of { label, value }
  const specs =
    item.specs && typeof item.specs === 'object'
      ? Object.entries(item.specs).map(([label, value]) => ({
          label,
          value: String(value),
        }))
      : [];

  const collections = (item.collections || []).map(
    (c) => c.collection?.slug || c.collectionId || '',
  );

  const rawStatus = (item.status || 'DRAFT').toLowerCase();
  const status: ProductStatus =
    rawStatus === 'published'
      ? 'published'
      : rawStatus === 'archived'
      ? 'archived'
      : 'draft';

  return {
    id: item.id,
    slug: item.slug || '',
    title: item.title || '',
    brand: item.brand?.name || '',
    brandOrder: typeof item.brand?.order === 'number' ? item.brand.order : undefined,
    category: item.category?.slug || item.categoryId || '',
    subcategory: item.subcategory?.name || item.subcategory?.slug || '',
    collections,
    tags: item.tags || [],
    images,
    price: Number(item.price),
    salePrice: item.salePrice !== null && item.salePrice !== undefined ? Number(item.salePrice) : undefined,
    cost: Number(item.cost || 0),
    rating: Number(item.rating || 0),
    reviewCount: Number(item.reviewCount || 0),
    sold: Number(item.sold || 0),
    createdAt: item.createdAt || '',
    status,
    shortDescription: item.shortDescription || '',
    description: item.description || '',
    colors,
    sizes,
    variants,
    specs,
    isNew: Boolean(item.isNew),
    isBestseller: Boolean(item.isBestseller),
    preorder: Boolean(item.preorder),
    preorderNote: item.preorderNote || undefined,
    weightGrams: Number(item.weightGrams || 0),
    barcode: item.barcode || '',
  };
}

/** Server-side list query (see backend QueryProductDto). */
export interface ProductListQuery {
  category?: string;
  subcategory?: string;
  brand?: string;
  collection?: string;
  status?: ProductStatus | 'all';
  search?: string;
  /** Product ids or slugs (max 100). */
  ids?: string[];
  categories?: string[];
  brands?: string[];
  sizes?: string[];
  colors?: string[];
  isBestseller?: boolean;
  isNew?: boolean;
  inStock?: boolean;
  onSale?: boolean;
  stock?: 'low' | 'out';
  minRating?: number;
  minPrice?: number;
  maxPrice?: number;
  page?: number;
  limit?: number;
  sort?: 'featured' | 'relevance' | 'newest' | 'price_asc' | 'price_desc' | 'popular' | 'rating';
  sortBy?: 'order' | 'createdAt' | 'price' | 'title' | 'sold' | 'rating';
  sortOrder?: 'asc' | 'desc';
  /** Admin: preview an automated collection rule before saving it */
  ruleField?: 'Tag' | 'Title' | 'Price';
  ruleOp?: string;
  ruleValue?: string;
}

export type ProductStatusCounts = Record<'all' | 'PUBLISHED' | 'DRAFT' | 'ARCHIVED', number>;

export interface ProductListResult {
  items: Product[];
  meta: PaginatedMeta;
  /** Storefront: corrected query that was used when the original found nothing. */
  suggestion: string | null;
  /** Owner: product counts per status for the current search / filters. */
  statusCounts?: ProductStatusCounts;
}

export interface ProductFacets {
  total: number;
  categories: Array<{ id: string; slug: string; name: string; parentId: string | null; count: number }>;
  brands: Array<{ id: string; slug: string; name: string; order: number; count: number }>;
  sizes: Array<{ value: string; count: number }>;
  colors: Array<{ name: string; hex: string | null; count: number }>;
  inStockCount: number;
  onSaleCount: number;
  price: { min: number; max: number };
}

type ProductListResponse =
  | BackendProduct[]
  | (ApiResponse<BackendProduct[]> & {
      meta?: Partial<PaginatedMeta> & {
        suggestion?: string;
        statusCounts?: ProductStatusCounts;
      };
    });

function buildProductQuery(query: ProductListQuery): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    if (value === 'all' && key !== 'ruleValue' && key !== 'search') continue;
    if (Array.isArray(value)) {
      if (value.length) sp.set(key, value.join(','));
    } else if (key === 'status') {
      sp.set(key, String(value).toUpperCase());
    } else {
      sp.set(key, String(value));
    }
  }
  return sp.toString();
}

export const productService = {
  /**
   * Create a new product in the backend
   */
  async createProduct(
    payload: CreateProductPayload,
  ): Promise<ApiResponse<ProductResponseData>> {
    return await apiClient.post<ApiResponse<ProductResponseData>>(
      '/owner/products',
      payload,
    );
  },

  /**
   * Get all products from the backend with optional query filters
   */
  /**
   * One page of products, filtered, searched and sorted on the server.
   * Use this for every list screen; `meta` carries the totals.
   */
  async listProducts(
    query: ProductListQuery = {},
    storefront = false,
    init?: { signal?: AbortSignal },
  ): Promise<ProductListResult> {
    const path = storefront ? '/customer/catalog/products' : '/owner/products';
    const qs = buildProductQuery(query);
    const res = await apiClient.get<ProductListResponse>(qs ? `${path}?${qs}` : path, undefined, init?.signal);
    const list = Array.isArray(res) ? res : res?.data;
    if (!Array.isArray(list)) throw new Error('Invalid product list response');
    const meta = (!Array.isArray(res) && res?.meta) || undefined;
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    return {
      items: list.map(mapBackendProductToFrontend),
      meta: {
        total: meta?.total ?? list.length,
        page: meta?.page ?? page,
        limit: meta?.limit ?? limit,
        totalPages: meta?.totalPages ?? 1,
        hasNextPage: meta?.hasNextPage ?? false,
        hasPreviousPage: meta?.hasPreviousPage ?? page > 1,
      },
      suggestion: meta?.suggestion ?? null,
      statusCounts: meta?.statusCounts,
    };
  },

  /** Storefront filter-panel counts for the same query as listProducts. */
  async getProductFacets(
    query: ProductListQuery = {},
    init?: { signal?: AbortSignal },
  ): Promise<ProductFacets> {
    const { page: _page, limit: _limit, sort: _sort, ...rest } = query;
    void _page; void _limit; void _sort;
    const qs = buildProductQuery(rest);
    const res = await apiClient.get<ApiResponse<ProductFacets>>(
      qs ? `/customer/catalog/products/facets?${qs}` : '/customer/catalog/products/facets',
      undefined,
      init?.signal,
    );
    if (!res?.data) throw new Error('Invalid product facets response');
    return res.data;
  },

  /**
   * Every product matching the filters (walks all pages).
   * Prefer listProducts: this exists for callers that genuinely need the full set.
   */
  async getProducts(params?: {
    category?: string;
    subcategory?: string;
    brand?: string;
    collection?: string;
    status?: ProductStatus | 'all';
    search?: string;
  }, storefront = false): Promise<Product[]> {
    const items: Product[] = [];
    for (let page = 1; page <= 500; page++) {
      const { items: batch, meta } = await this.listProducts(
        { ...params, page, limit: 100 },
        storefront,
      );
      items.push(...batch);
      if (!meta.hasNextPage || batch.length === 0) break;
    }
    return items;
  },

  /**
   * Get a single published product by slug from public storefront catalog
   */
  async getPublicProductBySlug(slug: string): Promise<Product | undefined> {
    const endpoint = `/customer/catalog/products/${encodeURIComponent(slug)}`;
    const res = await apiClient.get<ApiResponse<BackendProduct> | BackendProduct>(endpoint);
    const rawProduct = res && typeof res === 'object' && 'data' in res ? res.data : res;
    if (rawProduct && rawProduct.id) {
      return mapBackendProductToFrontend(rawProduct);
    }
    return undefined;
  },

  /**
   * Get a single product by ID or Slug from backend
   */
  async getProductById(idOrSlug: string): Promise<Product | undefined> {
    const endpoint = `/owner/products/${idOrSlug}`;
    const res = await apiClient.get<ApiResponse<BackendProduct> | BackendProduct>(endpoint);
    const rawProduct = res && typeof res === 'object' && 'data' in res ? res.data : res;
    if (rawProduct && rawProduct.id) {
      return mapBackendProductToFrontend(rawProduct);
    }
    return undefined;
  },

  /**
   * Update an existing product by ID or Slug in the backend
   */
  async updateProduct(
    idOrSlug: string,
    payload: Partial<CreateProductPayload>,
  ): Promise<ApiResponse<ProductResponseData>> {
    return await apiClient.patch<ApiResponse<ProductResponseData>>(
      `/owner/products/${idOrSlug}`,
      payload,
    );
  },

  /**
   * Save or update product helper
   */
  async saveProduct(product: Product): Promise<Product> {
    if (product.id) {
      const res = await apiClient.patch<ApiResponse<BackendProduct>>(`/owner/products/${product.id}`, product);
      if (!res?.data) throw new Error('Product update returned no product data');
      return mapBackendProductToFrontend(res.data);
    }
    const res = await apiClient.post<ApiResponse<BackendProduct>>('/owner/products', product);
    if (!res?.data) throw new Error('Product creation returned no product data');
    return mapBackendProductToFrontend(res.data);
  },

  /**
   * Delete product by ID or Slug
   */
  async deleteProduct(idOrSlug: string): Promise<boolean> {
    try {
      await apiClient.delete(`/owner/products/${idOrSlug}`);
      return true;
    } catch (err) {
      console.error(`Failed to delete product ${idOrSlug}:`, err);
      throw err;
    }
  },

  /**
   * Save drag & drop order (product ids, top to bottom).
   * May be a filtered subset: those products are rearranged among their own slots.
   */
  async reorderProducts(ids: string[]): Promise<void> {
    await apiClient.patch('/owner/products/reorder', { ids });
  },

  /**
   * Adjust stock for a variant
   */
  async adjustStock(
    productId: string,
    variantId: string,
    delta: number,
  ): Promise<boolean> {
    await apiClient.patch(`/owner/products/${productId}/variants/${variantId}/stock`, {
      delta,
    });
    return true;
  },
};
