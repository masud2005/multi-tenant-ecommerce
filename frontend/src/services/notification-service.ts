import { apiClient, ApiResponse } from './api-client';

export interface NotificationTemplateVariable {
  tag: string;
  name: string;
  description: string;
  example: string;
}

export interface NotificationTemplateDto {
  id: string;
  key: string;
  event: string;
  group: string;
  description: string;
  email: boolean;
  inApp: boolean;
  emailSubject: string;
  emailBody: string;
  inAppTitle: string;
  inAppMessage: string;
  variables: NotificationTemplateVariable[];
  updatedAt?: string;
}

export interface NotificationItem {
  id: string;
  tenantId: string;
  userId: string;
  title: string;
  message: string;
  type: 'ORDER' | 'INVENTORY' | 'PAYMENT' | 'SYSTEM' | string;
  link?: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface NotificationListResponse {
  items: NotificationItem[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    unreadCount: number;
    hasNextPage?: boolean;
    hasPreviousPage?: boolean;
    /** Count per type for the current search/unread filter, plus `all` */
    typeCounts?: Record<string, number>;
  };
}

export interface QueryNotificationsParams {
  page?: number;
  limit?: number;
  unreadOnly?: boolean;
  /** ORDER | INVENTORY | PAYMENT | SYSTEM | ... ('all' or empty = any) */
  type?: string;
  search?: string;
}

class NotificationService {
  /**
   * 1. Get current authenticated user's notifications and unread count
   */
  async getNotifications(params: QueryNotificationsParams = {}): Promise<NotificationListResponse> {
    try {
      const searchParams = new URLSearchParams();
      if (params.page) searchParams.append('page', String(params.page));
      if (params.limit) searchParams.append('limit', String(params.limit));
      if (params.unreadOnly !== undefined) searchParams.append('unreadOnly', String(params.unreadOnly));
      if (params.type && params.type.toLowerCase() !== 'all') searchParams.append('type', params.type);
      if (params.search?.trim()) searchParams.append('search', params.search.trim());

      const queryString = searchParams.toString();
      const endpoint = `/notifications${queryString ? `?${queryString}` : ''}`;

      const res = await apiClient.get<ApiResponse<NotificationListResponse> | NotificationListResponse>(endpoint);
      
      // Handle ApiResponse wrapper if present
      if (res && typeof res === 'object' && 'data' in res && res.data && typeof res.data === 'object' && 'items' in res.data) {
        return res.data;
      }
      if (res && typeof res === 'object' && 'items' in res && Array.isArray(res.items)) {
        return res;
      }
      return { items: [], meta: { total: 0, page: 1, limit: 20, totalPages: 0, unreadCount: 0 } };
    } catch (error) {
      console.error('Failed to fetch notifications:', error);
      return {
        items: [],
        meta: { total: 0, page: 1, limit: 20, totalPages: 0, unreadCount: 0 },
      };
    }
  }

  /**
   * 2. Mark a single notification as read
   */
  async markAsRead(id: string): Promise<NotificationItem | null> {
    try {
      const res = await apiClient.patch<ApiResponse<NotificationItem> | NotificationItem>(`/notifications/${id}/read`, {});
      if (res && typeof res === 'object' && 'data' in res) {
        return res.data ?? null;
      }
      if (res && typeof res === 'object' && 'id' in res) {
        return res;
      }
      return null;
    } catch (error) {
      console.error('Failed to mark notification as read:', error);
      return null;
    }
  }

  /**
   * 3. Mark all unread notifications as read
   */
  async markAllAsRead(): Promise<boolean> {
    try {
      await apiClient.patch('/notifications/read-all', {});
      return true;
    } catch (error) {
      console.error('Failed to mark all notifications as read:', error);
      return false;
    }
  }

  /**
   * 4. Delete a notification
   */
  async deleteNotification(id: string): Promise<boolean> {
    try {
      await apiClient.delete(`/notifications/${id}`);
      return true;
    } catch (error) {
      console.error('Failed to delete notification:', error);
      return false;
    }
  }

  /** Owner: list notification event templates (DB only — no mock). */
  async getTemplates(): Promise<NotificationTemplateDto[]> {
    const res = await apiClient.get<ApiResponse<NotificationTemplateDto[]>>(
      '/owner/notification-templates',
    );
    if (!Array.isArray(res?.data)) {
      throw new Error('Failed to load notification templates');
    }
    return res.data;
  }

  /** Owner: update template channels / copy. */
  async updateTemplate(
    id: string,
    payload: {
      email?: boolean;
      inApp?: boolean;
      subject?: string;
      body?: string;
      inAppTitle?: string;
      inAppMessage?: string;
    },
  ): Promise<NotificationTemplateDto> {
    const res = await apiClient.patch<ApiResponse<NotificationTemplateDto>>(
      `/owner/notification-templates/${encodeURIComponent(id)}`,
      payload,
    );
    if (!res?.data?.id) {
      throw new Error('Failed to update notification template');
    }
    return res.data;
  }
}

export const notificationService = new NotificationService();
