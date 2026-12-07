// Base HTTP API Client with auth refresh interceptor and FormData support
import { getCookie, setCookie } from '@/utils/cookies';
import type { ApiResponse } from '@/types';
import {
  getAuthToken,
  getRefreshToken,
  setAuthSession,
  clearAuthSession,
} from './auth/auth.storage';

export type { ApiResponse };

class ApiClient {
  private baseUrl: string;
  private isRefreshing = false;
  private refreshSubscribers: ((token: string) => void)[] = [];

  constructor() {
    this.baseUrl =
      process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api/v1';
  }

  private onTokenRefreshed(newToken: string) {
    this.refreshSubscribers.forEach((callback) => callback(newToken));
    this.refreshSubscribers = [];
  }

  private onTokenRefreshFailed() {
    this.refreshSubscribers.forEach((callback) => callback(''));
    this.refreshSubscribers = [];
  }

  private addRefreshSubscriber(callback: (token: string) => void) {
    this.refreshSubscribers.push(callback);
  }

  public async refreshToken(): Promise<string | null> {
    if (this.isRefreshing) {
      return new Promise((resolve) => {
        this.addRefreshSubscriber((token) => resolve(token || null));
      });
    }

    this.isRefreshing = true;
    try {
      const newToken = await this.tryRefreshToken();
      this.isRefreshing = false;
      if (newToken) {
        this.onTokenRefreshed(newToken);
      } else {
        this.onTokenRefreshFailed();
      }
      return newToken;
    } catch {
      this.isRefreshing = false;
      this.onTokenRefreshFailed();
      return null;
    }
  }

  private async tryRefreshToken(): Promise<string | null> {
    const refreshToken = getRefreshToken();
    if (!refreshToken) return null;

    try {
      const response = await fetch(`${this.baseUrl}/auth/refresh-token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(typeof window === 'undefined' ? {} : { 'x-store-domain': window.location.hostname }),
        },
        body: JSON.stringify({ refreshToken }),
      });

      if (!response.ok) {
        // Only wipe cookies when the server confirms the refresh token is invalid/revoked.
        // Never log the user out on transient 5xx errors or server restarts.
        if (response.status === 401 || response.status === 403) {
          clearAuthSession();
        }
        return null;
      }

      const json = await response.json();
      const newAccessToken = json.data?.accessToken;
      const newRefreshToken = json.data?.refreshToken || refreshToken;
      const user = json.data?.user;

      if (newAccessToken) {
        setAuthSession({
          accessToken: newAccessToken,
          refreshToken: newRefreshToken,
          user,
        });
        return newAccessToken;
      }
      return null;
    } catch {
      // Preserve session cookies on temporary network/offline errors
      return null;
    }
  }

  private async request<T>(endpoint: string, options: RequestInit = {}, isRetry = false): Promise<T> {
    const url = endpoint.startsWith('http')
      ? endpoint
      : `${this.baseUrl}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`;

    const headers: Record<string, string> = {
      ...((options.headers as Record<string, string>) || {}),
    };

    // Auto-detect multipart form data
    const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;

    // Set JSON content type only if not FormData and not already specified
    if (!isFormData && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    // Attach credentials and tenant headers if on client
    if (typeof window !== 'undefined') {
      const token = getAuthToken();
      if (token && !headers['Authorization']) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      headers['x-store-domain'] = window.location.hostname;
      if (!token && (/^\/cart(?:\/|$)/.test(endpoint) || endpoint === '/customer/orders')) {
        let session = getCookie('guest_cart');
        if (!session) {
          session = crypto.randomUUID();
          setCookie('guest_cart', session);
        }
        headers['x-session-token'] = session;
      }
    }

    try {
      const response = await fetch(url, {
        ...options,
        cache: options.method === 'GET' ? 'no-store' : options.cache,
        headers,
      });

      // Handle 401 Unauthorized by attempting a token refresh
      if (
        response.status === 401 &&
        !isRetry &&
        !endpoint.includes('/auth/login') &&
        !endpoint.includes('/auth/refresh-token')
      ) {
        const newToken = await this.refreshToken();
        if (newToken) {
          headers['Authorization'] = `Bearer ${newToken}`;
          return this.request<T>(endpoint, { ...options, headers }, true);
        }
      }

      if (!response.ok) {
        const errorBody = await response.json().catch(() => ({}));
        const errorMessage =
          (typeof errorBody.message === 'string'
            ? errorBody.message
            : Array.isArray(errorBody.message)
            ? errorBody.message.join(', ')
            : null) ||
          errorBody.error ||
          `Request failed with status ${response.status}`;
        const error = new Error(errorMessage) as Error & { body?: unknown };
        error.body = errorBody;
        throw error;
      }

      return await response.json();
    } catch (error: unknown) {
      console.error(`API Error on [${options.method || 'GET'}] ${endpoint}:`, error);
      throw error;
    }
  }

  get<T>(endpoint: string, headers?: HeadersInit, signal?: AbortSignal) {
    return this.request<T>(endpoint, { method: 'GET', headers, signal });
  }

  post<T>(endpoint: string, body?: unknown, headers?: HeadersInit) {
    const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
    return this.request<T>(endpoint, {
      method: 'POST',
      headers,
      body: isFormData ? body : body ? JSON.stringify(body) : undefined,
    });
  }

  put<T>(endpoint: string, body?: unknown, headers?: HeadersInit) {
    const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
    return this.request<T>(endpoint, {
      method: 'PUT',
      headers,
      body: isFormData ? body : body ? JSON.stringify(body) : undefined,
    });
  }

  patch<T>(endpoint: string, body?: unknown, headers?: HeadersInit) {
    const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
    return this.request<T>(endpoint, {
      method: 'PATCH',
      headers,
      body: isFormData ? body : body ? JSON.stringify(body) : undefined,
    });
  }

  delete<T>(endpoint: string, body?: unknown, headers?: HeadersInit) {
    return this.request<T>(endpoint, {
      method: 'DELETE',
      headers,
      body: body != null ? JSON.stringify(body) : undefined,
    });
  }
}

export const apiClient = new ApiClient();
