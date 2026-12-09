import { apiClient } from './api-client';
import type { ApiResponse } from '@/types';

export interface MediaAsset {
  id: string;
  name: string;
  url: string;
  size: string;
  dims?: string;
  dimensions?: string;
  alt: string;
  usedIn: number;
  createdAt?: string;
}

export interface QueryMediaParams {
  filter?: 'all' | 'noalt' | 'unused';
  search?: string;
  page?: number;
  limit?: number;
}

export interface MediaResponseData {
  assets: MediaAsset[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    hasNextPage?: boolean;
    hasPreviousPage?: boolean;
  };
  /** Library-wide counts per filter tab (not affected by search/filter) */
  counts?: {
    all: number;
    noalt: number;
    unused: number;
  };
  metrics: {
    total: number;
    noAltCount: number;
    unusedCount: number;
    storageUsedFormatted: string;
    storageLimitFormatted: string;
    storagePercent: number;
  };
}

export interface BulkMediaUploadResult {
  uploaded: MediaAsset[];
  failed: Array<{ name: string; reason: string }>;
  totalReceived: number;
  uploadedCount: number;
  failedCount: number;
}

interface SignedUploadParams {
  uploadUrl: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  publicId: string;
  tags?: string;
}

interface CloudinaryUploadResponse {
  secure_url?: string;
  bytes?: number;
  width?: number;
  height?: number;
  error?: { message?: string };
}

async function uploadDirect(
  files: File[],
  alt?: string,
): Promise<BulkMediaUploadResult> {
  const trimmedAlt = alt?.trim() || undefined;

  // 1) Ask our API to validate + sign (tiny JSON request)
  const signRes = await apiClient.post<
    ApiResponse<{ signatures: SignedUploadParams[] }>
  >('/owner/media/upload/sign', {
    files: files.map((f) => ({ name: f.name, type: f.type, size: f.size })),
  });
  const signatures = signRes.data.signatures;

  // 2) Upload each file straight to Cloudinary
  const failed: Array<{ name: string; reason: string }> = [];
  const items: Array<{
    name: string;
    url: string;
    bytes: number;
    width?: number;
    height?: number;
    alt?: string;
  }> = [];

  await Promise.all(
    files.map(async (file, i) => {
      const sig = signatures[i];
      try {
        const form = new FormData();
        form.append('file', file);
        form.append('api_key', sig.apiKey);
        form.append('timestamp', String(sig.timestamp));
        form.append('signature', sig.signature);
        form.append('folder', sig.folder);
        form.append('public_id', sig.publicId);
        if (sig.tags) form.append('tags', sig.tags);

        const res = await fetch(sig.uploadUrl, { method: 'POST', body: form });
        const json = (await res.json().catch(() => ({}))) as CloudinaryUploadResponse;
        if (!res.ok || !json.secure_url) {
          throw new Error(json.error?.message || 'Cloud upload failed');
        }
        items.push({
          name: file.name,
          url: json.secure_url,
          bytes: json.bytes ?? file.size,
          width: json.width,
          height: json.height,
          alt: trimmedAlt,
        });
      } catch (err) {
        failed.push({
          name: file.name,
          reason: err instanceof Error ? err.message : 'Upload failed',
        });
      }
    }),
  );

  // 3) Register successful uploads in the media library
  let uploaded: MediaAsset[] = [];
  if (items.length > 0) {
    const reg = await apiClient.post<ApiResponse<BulkMediaUploadResult>>(
      '/owner/media/upload/register',
      { items },
    );
    uploaded = reg.data.uploaded ?? [];
    failed.push(...(reg.data.failed ?? []));
  }

  return {
    uploaded,
    failed,
    totalReceived: files.length,
    uploadedCount: uploaded.length,
    failedCount: failed.length,
  };
}

export const mediaService = {
  // List media assets
  async getMedia(params?: QueryMediaParams): Promise<ApiResponse<MediaResponseData>> {
    const searchParams = new URLSearchParams();
    if (params?.filter && params.filter !== 'all') {
      searchParams.set('filter', params.filter);
    }
    if (params?.search?.trim()) {
      searchParams.set('search', params.search.trim());
    }
    if (params?.page) {
      searchParams.set('page', String(params.page));
    }
    if (params?.limit) {
      searchParams.set('limit', String(params.limit));
    }

    const query = searchParams.toString();
    const endpoint = query ? `/owner/media?${query}` : '/owner/media';
    return await apiClient.get<ApiResponse<MediaResponseData>>(endpoint);
  },

  // Upload one image: browser -> Cloudinary directly, then register in media library
  async uploadFile(
    file: File,
    options?: { alt?: string },
  ): Promise<ApiResponse<MediaAsset>> {
    const res = await uploadDirect([file], options?.alt);
    const asset = res.uploaded[0];
    if (!asset) {
      throw new Error(res.failed[0]?.reason || 'Upload failed');
    }
    return { success: true, data: asset, message: 'Image uploaded successfully' };
  },

  // Bulk upload: browser -> Cloudinary directly (avoids serverless body-size limits)
  async uploadFilesBulk(
    files: File[],
  ): Promise<ApiResponse<BulkMediaUploadResult>> {
    const data = await uploadDirect(files);
    return { success: true, data };
  },

  // Save new media asset record
  async createMedia(dto: {
    name: string;
    url: string;
    size?: string;
    dimensions?: string;
    alt?: string;
  }): Promise<ApiResponse<MediaAsset>> {
    return await apiClient.post<ApiResponse<MediaAsset>>('/owner/media', dto);
  },

  // Update alt text or name
  async updateMedia(
    id: string,
    dto: { alt?: string; name?: string },
  ): Promise<ApiResponse<MediaAsset>> {
    return await apiClient.patch<ApiResponse<MediaAsset>>(`/owner/media/${encodeURIComponent(id)}`, dto);
  },

  // Delete media asset
  async deleteMedia(id: string): Promise<ApiResponse<{ id?: string }>> {
    return await apiClient.delete<ApiResponse<{ id?: string }>>(`/owner/media/${encodeURIComponent(id)}`);
  },

  // Bulk delete media assets from storage and database
  async deleteMediaBulk(ids: string[]): Promise<
    ApiResponse<{
      deletedIds: string[];
      failed: Array<{ id: string; name: string; reason: string }>;
      deletedCount: number;
      failedCount: number;
    }>
  > {
    return await apiClient.post('/owner/media/bulk-delete', { ids });
  },
};

