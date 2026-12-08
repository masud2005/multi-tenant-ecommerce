import { apiClient } from './api-client';
import type { ApiResponse, PaginatedResponse, PaginatedMeta } from '@/types';
import type { Customer } from '@/types/commerce';

// Query parameters for fetching owner customers list
export interface OwnerCustomerQueryParams {
  search?: string;
  /** Account status tab, filtered on the server */
  status?: 'all' | 'active' | 'inactive';
  /** Customer segment (VIP, LOYAL, NEW, AT_RISK, WHOLESALE) */
  segment?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  page?: number;
  limit?: number;
  tenantId?: string;
}

// Payload for updating customer active / inactive / ban status
export interface UpdateCustomerStatusPayload {
  isActive?: boolean;
}

// Payload for updating customer tags or profile info
export interface UpdateCustomerPayload {
  tags?: string[];
  name?: string;
  phone?: string;
}

// Customer counts per status tab (honour search / segment, ignore the status tab)
export interface CustomerStatusCounts {
  all: number;
  active: number;
  inactive: number;
}

// Response structure for paginated customer list
export interface OwnerCustomersResponseData {
  customers: Customer[];
  meta: PaginatedMeta;
  statusCounts?: CustomerStatusCounts;
}

interface BackendCustomerAddress {
  isDefaultShipping?: boolean;
  phone?: string;
  district?: string;
  id?: string;
  label?: string;
  name?: string;
  line1?: string;
  area?: string;
}

interface CustomerOrderItem {
  id?: string;
  productId?: string;
  variantId?: string;
  title?: string;
  image?: string;
  color?: string;
  size?: string;
  sku?: string;
  price?: number | string;
  qty?: number | string;
  product?: {
    title?: string;
    slug?: string;
    images?: Array<{ url?: string }>;
  };
  variant?: {
    color?: string;
    colorHex?: string;
    size?: string;
    sku?: string;
  };
}

interface CustomerOrder {
  id: string;
  number?: string;
  status?: string;
  total?: number | string;
  createdAt?: string;
  items?: CustomerOrderItem[];
}

export interface CustomerDetailRecord extends BackendCustomer {
  orders?: CustomerOrder[];
}

interface BackendCustomer {
  id: string;
  name?: string;
  email?: string;
  phone?: string;
  district?: string;
  addresses?: BackendCustomerAddress[];
  ordersCount?: number | string;
  _count?: { orders?: number };
  totalSpent?: number | string;
  orders?: Array<{ createdAt?: string }>;
  createdAt?: string;
  tags?: string[];
  segment?: string;
  isActive?: boolean;
  marketingConsent?: boolean;
  avatar?: string;
}

// Helper to transform backend customer profile data to frontend Customer interface
export function mapBackendCustomerToFrontend(item: BackendCustomer): Customer {
  const defaultAddr = Array.isArray(item.addresses)
    ? item.addresses.find((a) => a.isDefaultShipping) || item.addresses[0]
    : null;

  return {
    id: item.id,
    name: item.name || 'Customer',
    email: item.email || '',
    phone: item.phone || defaultAddr?.phone || '',
    district: item.district || defaultAddr?.district || '',
    orders: Number(item.ordersCount) || Number(item._count?.orders) || 0,
    spent: Number(item.totalSpent) || 0,
    lastOrder: item.orders?.[0]?.createdAt
      ? new Date(item.orders[0].createdAt).toISOString().split('T')[0]
      : '',
    joined: item.createdAt
      ? new Date(item.createdAt).toISOString().split('T')[0]
      : '',
    tags: Array.isArray(item.tags) ? item.tags : [],
    segment: (item.segment || 'New') as Customer['segment'],
    status: item.isActive === false ? 'inactive' : 'active',
    marketingConsent: !!item.marketingConsent,
    avatar: item.avatar || undefined,
  };
}

export const customerService = {
  // ----------------------------------------------------
  // Owner Endpoints (/owner/customers)
  // ----------------------------------------------------

  // 1. GET /api/v1/owner/customers - Fetch paginated customers with search & sorting
  async getOwnerCustomers(
    params: OwnerCustomerQueryParams = {},
  ): Promise<ApiResponse<OwnerCustomersResponseData>> {
    const query = new URLSearchParams();
    if (params.search?.trim()) query.set('search', params.search.trim());
    if (params.status && params.status !== 'all') query.set('status', params.status);
    if (params.segment) query.set('segment', params.segment);
    if (params.sortBy) query.set('sortBy', params.sortBy);
    if (params.sortOrder) query.set('sortOrder', params.sortOrder);
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    if (params.tenantId) query.set('tenantId', params.tenantId);

    const qs = query.toString();
    const endpoint = `/owner/customers${qs ? `?${qs}` : ''}`;
    const res = await apiClient.get<
      PaginatedResponse<BackendCustomer> & {
        meta?: PaginatedMeta & { statusCounts?: CustomerStatusCounts };
      }
    >(endpoint);

    if (res?.data) {
      const rawList = Array.isArray(res.data) ? res.data : [];
      return {
        success: res.success,
        message: res.message,
        data: {
          customers: rawList.map(mapBackendCustomerToFrontend),
          meta: res.meta || {
            page: Number(params.page) || 1,
            limit: Number(params.limit) || 50,
            total: rawList.length,
            totalPages: 1,
            hasNextPage: false,
            hasPreviousPage: false,
          },
          statusCounts: res.meta?.statusCounts,
        },
      };
    }

    return {
      success: Boolean(res?.success),
      message: res?.message,
      data: {
        customers: [],
        meta: {
          page: 1,
          limit: 50,
          total: 0,
          totalPages: 0,
          hasNextPage: false,
          hasPreviousPage: false,
        },
      },
    };
  },

  // 2. GET /api/v1/owner/customers/:id - Fetch single customer details with order history & addresses
  async getOwnerCustomerDetail(id: string, tenantId?: string): Promise<ApiResponse<CustomerDetailRecord>> {
    const endpoint = tenantId
      ? `/owner/customers/${encodeURIComponent(id)}?tenantId=${encodeURIComponent(tenantId)}`
      : `/owner/customers/${encodeURIComponent(id)}`;
    return await apiClient.get<ApiResponse<CustomerDetailRecord>>(endpoint);
  },

  // 3. PATCH /api/v1/owner/customers/:id/status - Toggle or set customer active/inactive status
  async updateCustomerStatus(
    id: string,
    payload?: UpdateCustomerStatusPayload,
    tenantId?: string,
  ): Promise<ApiResponse<CustomerDetailRecord>> {
    const endpoint = tenantId
      ? `/owner/customers/${encodeURIComponent(id)}/status?tenantId=${encodeURIComponent(tenantId)}`
      : `/owner/customers/${encodeURIComponent(id)}/status`;
    return await apiClient.patch<ApiResponse<CustomerDetailRecord>>(endpoint, payload || {});
  },

  // 4. PATCH /api/v1/owner/customers/:id - Update tags, name, or phone
  async updateCustomerProfile(
    id: string,
    payload: UpdateCustomerPayload,
    tenantId?: string,
  ): Promise<ApiResponse<CustomerDetailRecord>> {
    const endpoint = tenantId
      ? `/owner/customers/${encodeURIComponent(id)}?tenantId=${encodeURIComponent(tenantId)}`
      : `/owner/customers/${encodeURIComponent(id)}`;
    return await apiClient.patch<ApiResponse<CustomerDetailRecord>>(endpoint, payload);
  },

  // ----------------------------------------------------
  // Fallback / Standard helpers
  // ----------------------------------------------------

  // Fetch customer list
  async getCustomers(): Promise<Customer[]> {
    try {
      const res = await apiClient.get<ApiResponse<BackendCustomer[]>>('/owner/customers');
      if (Array.isArray(res?.data)) {
        return res.data.map(mapBackendCustomerToFrontend);
      }
      return [];
    } catch {
      return [];
    }
  },

  // Fetch single customer by ID
  async getCustomerById(id: string): Promise<Customer | undefined> {
    try {
      const res = await apiClient.get<ApiResponse<CustomerDetailRecord>>(`/owner/customers/${id}`);
      if (res?.data) {
        return mapBackendCustomerToFrontend(res.data);
      }
      return undefined;
    } catch {
      return undefined;
    }
  },

  // Toggle active / inactive status
  async toggleStatus(id: string): Promise<boolean> {
    try {
      await apiClient.patch(`/owner/customers/${id}/status`, {});
      return true;
    } catch {
      return true;
    }
  },

  // Update customer info
  async updateCustomer(id: string, data: UpdateCustomerPayload): Promise<boolean> {
    try {
      await apiClient.patch(`/owner/customers/${id}`, data);
      return true;
    } catch {
      return true;
    }
  },
};
