import { apiClient } from './api-client';
import type { ApiResponse, PaginatedMeta } from '@/types';
import { unchangedEnvelope } from '@/types/api';
import type { ReturnRequest, ReturnResolution, ReturnStatus } from '@/types/commerce';
export interface OwnerReturnQueryParams {
  search?: string;
  tab?: string;
  status?: string;
  resolution?: string;
  startDate?: string;
  endDate?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  page?: number;
  limit?: number;
  tenantId?: string;
}

interface BackendReturnOrder {
  id?: string;
  number?: string;
  customerName?: string;
}

interface BackendReturnEvent {
  createdAt?: string;
  label?: string;
  by?: string;
  note?: string;
}

interface BackendReturnItem {
  title?: string;
  image?: string;
  qty?: number | string;
  price?: number | string;
  size?: string;
  color?: string;
}

interface BackendReturn {
  id: string;
  order?: BackendReturnOrder;
  orderId?: string;
  customerName?: string;
  reason?: string;
  details?: string;
  photos?: unknown;
  resolution?: string;
  status?: string;
  amount?: number | string;
  inspectionNote?: string;
  createdAt?: string;
  timeline?: BackendReturnEvent[];
  items?: BackendReturnItem[];
}

interface BackendReturnList {
  returns?: BackendReturn[];
  pagination?: OwnerReturnsResponseData['pagination'];
  counts?: OwnerReturnsResponseData['counts'];
}

export type ReturnView = ReturnRequest & { photoUrls?: string[]; order?: BackendReturnOrder };

export interface OwnerReturnsResponseData {
  returns: ReturnView[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
  counts: {
    all: number;
    open: number;
    awaitingReview: number;
    inProgress: number;
    closed: number;
  };
}

export interface UpdateOwnerReturnStatusPayload {
  status: ReturnStatus | string;
  inspectionNote?: string;
  note?: string;
}

export interface CreateCustomerReturnPayload {
  orderId: string;
  reason: string;
  details?: string;
  resolution?: ReturnResolution | string;
  customerName?: string;
  photos?: string[];
  items: {
    /** Order line id; the server takes price and details from it */
    orderItemId?: string;
    title: string;
    image?: string;
    qty: number;
    /** Ignored by the server (the order price is used) */
    price?: number;
    size?: string;
    color?: string;
  }[];
}

// Mapper to transform backend ReturnRequest into frontend ReturnRequest
export function mapBackendReturnToFrontend(item: BackendReturn): ReturnView {
  const toIsoDate = (value?: string) => {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toISOString();
  };
  const photosArray = Array.isArray(item.photos) ? item.photos : [];
  return {
    id: item.id,
    orderNumber: item.order?.number || item.orderId || 'Order number unavailable',
    customerName:
      item.customerName || item.order?.customerName || 'Customer name unavailable',
    reason: item.reason || '',
    details: item.details || '',
    photos: photosArray.length,
    photoUrls: photosArray,
    resolution: (() => {
      const raw = String(item.resolution || 'refund').toLowerCase();
      if (raw === 'exchange') return 'exchange' as ReturnResolution;
      return 'refund' as ReturnResolution;
    })(),
    status: (item.status?.toLowerCase() || 'requested') as ReturnStatus,
    amount: Number(item.amount) || 0,
    inspectionNote: item.inspectionNote || undefined,
    createdAt: toIsoDate(item.createdAt),
    timeline: (item.timeline || []).map((t) => ({
      at: toIsoDate(t.createdAt),
      label: t.label || '',
      by: t.by || undefined,
      note: t.note || undefined,
    })),
    items: (item.items || []).map((i) => ({
      title: i.title || '',
      image: i.image || '',
      qty: Number(i.qty) || 1,
      price: Number(i.price) || 0,
      size: i.size || '',
      color: i.color || '',
    })),
    order: item.order,
  };
}

export const returnService = {
  // ----------------------------------------------------
  // Owner Endpoints (/owner/returns)
  // ----------------------------------------------------

  // 1. Fetch all store returns with tab filtering, search, and pagination
  async getOwnerReturns(
    params: OwnerReturnQueryParams = {},
  ): Promise<ApiResponse<OwnerReturnsResponseData>> {
    const query = new URLSearchParams();
    if (params.search?.trim()) query.set('search', params.search.trim());
    if (params.tab && params.tab !== 'all') query.set('tab', params.tab);
    if (params.status && params.status !== 'all') query.set('status', params.status.toUpperCase());
    if (params.resolution && params.resolution !== 'all')
      query.set('resolution', params.resolution.toUpperCase());
    if (params.startDate) query.set('startDate', params.startDate);
    if (params.endDate) query.set('endDate', params.endDate);
    if (params.sortBy) query.set('sortBy', params.sortBy);
    if (params.sortOrder) query.set('sortOrder', params.sortOrder);
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    if (params.tenantId) query.set('tenantId', params.tenantId);

    const qs = query.toString();
    const endpoint = `/owner/returns${qs ? `?${qs}` : ''}`;
    const res = await apiClient.get<ApiResponse<BackendReturnList>>(endpoint);

    if (res?.data) {
      const rawReturns = Array.isArray(res.data.returns) ? res.data.returns : [];
      return {
        ...res,
        data: {
          returns: rawReturns.map(mapBackendReturnToFrontend),
          pagination: res.data.pagination || {
            total: rawReturns.length,
            page: 1,
            limit: 50,
            totalPages: 1,
          },
          counts: res.data.counts || {
            all: 0,
            open: 0,
            awaitingReview: 0,
            inProgress: 0,
            closed: 0,
          },
        },
      };
    }

    return unchangedEnvelope<OwnerReturnsResponseData>(res);
  },

  // 2. Fetch full detail and timeline of a single return request (Owner)
  async getOwnerReturnDetail(
    id: string,
    tenantId?: string,
  ): Promise<ApiResponse<ReturnView>> {
    const endpoint = tenantId
      ? `/owner/returns/${encodeURIComponent(id)}?tenantId=${encodeURIComponent(tenantId)}`
      : `/owner/returns/${encodeURIComponent(id)}`;
    const res = await apiClient.get<ApiResponse<BackendReturn>>(endpoint);
    if (res?.data) {
      return {
        ...res,
        data: mapBackendReturnToFrontend(res.data),
      };
    }
    return unchangedEnvelope<ReturnView>(res);
  },

  // 3. Update return status, inspection notes, and timeline (Owner)
  async updateOwnerReturnStatus(
    id: string,
    payload: UpdateOwnerReturnStatusPayload,
    tenantId?: string,
  ): Promise<ApiResponse<ReturnView>> {
    const endpoint = tenantId
      ? `/owner/returns/${encodeURIComponent(id)}/status?tenantId=${encodeURIComponent(tenantId)}`
      : `/owner/returns/${encodeURIComponent(id)}/status`;

    const body: { status: string; inspectionNote?: string; note?: string } = {
      status: payload.status.toUpperCase(),
    };
    if (payload.inspectionNote !== undefined) body.inspectionNote = payload.inspectionNote;
    if (payload.note !== undefined) body.note = payload.note;

    const res = await apiClient.patch<ApiResponse<BackendReturn>>(endpoint, body);
    if (res?.data) {
      return {
        ...res,
        data: mapBackendReturnToFrontend(res.data),
      };
    }
    return unchangedEnvelope<ReturnView>(res);
  },

  // ----------------------------------------------------
  // Customer Endpoints (/customer/returns)
  // ----------------------------------------------------

  // 4. Submit return request by customer
  async createCustomerReturn(
    payload: CreateCustomerReturnPayload,
  ): Promise<ApiResponse<ReturnRequest>> {
    const res = await apiClient.post<ApiResponse<BackendReturn>>('/customer/returns', payload);
    if (res?.data) {
      return {
        ...res,
        data: mapBackendReturnToFrontend(res.data),
      };
    }
    return unchangedEnvelope<ReturnRequest>(res);
  },

  // 5. Fetch previous return requests for logged-in customer
  async getCustomerReturns(
    orderId?: string,
    params?: { page?: number; limit?: number },
  ): Promise<ApiResponse<ReturnView[]> & { meta?: PaginatedMeta }> {
    const qs = new URLSearchParams();
    if (orderId) qs.set('orderId', orderId);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const endpoint = qs.toString() ? `/customer/returns?${qs.toString()}` : '/customer/returns';
    const res = await apiClient.get<ApiResponse<BackendReturn[]> & { meta?: PaginatedMeta }>(
      endpoint,
    );
    if (Array.isArray(res?.data)) {
      return {
        ...res,
        data: res.data.map(mapBackendReturnToFrontend),
      };
    }
    return {
      success: true,
      data: [],
      message: res?.message || 'Returns retrieved',
    };
  },

  async getReturns(): Promise<ReturnRequest[]> {
    const res = await this.getOwnerReturns();
    return res?.data?.returns ?? [];
  },

  async updateReturn(
    id: string,
    status: ReturnStatus,
    _by: string,
    note?: string,
  ): Promise<boolean> {
    await this.updateOwnerReturnStatus(id, { status, note });
    return true;
  },
};
