import { apiClient, ApiResponse } from './api-client';
import type {
  Product,
  ProductStatus,
  CreateProductPayload,
  ProductResponseData,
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
  brand?: { name?: string } | null;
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
    weightGrams: Number(item.weightGrams || 0),
    barcode: item.barcode || '',
  };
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
  async getProducts(params?: {
    category?: string;
    subcategory?: string;
    brand?: string;
    collection?: string;
    status?: ProductStatus | 'all';
    search?: string;
  }, storefront = false): Promise<Product[]> {
    const searchParams = new URLSearchParams();
    if (params?.category && params.category !== 'all') {
      searchParams.append('category', params.category);
    }
    if (params?.subcategory && params.subcategory !== 'all') {
      searchParams.append('subcategory', params.subcategory);
    }
    if (params?.brand && params.brand !== 'all') {
      searchParams.append('brand', params.brand);
    }
    if (params?.collection && params.collection !== 'all') {
      searchParams.append('collection', params.collection);
    }
    if (params?.status && params.status !== 'all') {
      searchParams.append('status', params.status.toUpperCase());
    }
    if (params?.search) {
      searchParams.append('search', params.search);
    }

    const path = storefront ? '/customer/catalog/products' : '/owner/products';
    const items: Product[] = [];
    for (let page = 1; ; page++) {
      if (storefront) {
        searchParams.set('page', String(page));
        searchParams.set('limit', '100');
      }
      const query = searchParams.toString();
      const res = await apiClient.get<ApiResponse<BackendProduct[]> | BackendProduct[]>(query ? `${path}?${query}` : path);
      const list = Array.isArray(res) ? res : res?.data;
      if (!Array.isArray(list)) throw new Error('Invalid product list response');
      items.push(...list.map(mapBackendProductToFrontend));
      if (!storefront || list.length < 100) return items;
    }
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
