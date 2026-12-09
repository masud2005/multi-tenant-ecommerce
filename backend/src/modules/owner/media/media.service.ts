import { Prisma } from '../../../../prisma/generated/client';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { StorageService } from '../../../shared/storage/storage.service';
import { QueryMediaDto } from './dto/query-media.dto';
import { CreateMediaDto } from './dto/create-media.dto';
import { UpdateMediaDto } from './dto/update-media.dto';
import { RegisterUploadsDto, SignUploadDto } from './dto/direct-upload.dto';
import { ResponseHelper } from '../../../common/helpers/response.helper';

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const MAX_BULK_FILES = 20;
const BULK_UPLOAD_CONCURRENCY = 4;
const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
]);

function formatStorageKb(totalKb: number): string {
  if (totalKb >= 1024 * 1024)
    return `${(totalKb / (1024 * 1024)).toFixed(2)} GB`;
  if (totalKb >= 1024) return `${(totalKb / 1024).toFixed(1)} MB`;
  return `${Math.round(totalKb)} KB`;
}

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storageService: StorageService,
  ) {}

  private async resolveTenantId(tenantId?: string): Promise<string> {
    if (!tenantId) {
      throw new NotFoundException('Store tenant context not found');
    }
    const exists = await this.prisma.tenant.findFirst({
      where: { id: tenantId, deletedAt: null },
      select: { id: true },
    });
    if (!exists) {
      throw new NotFoundException('Store tenant context not found');
    }
    return exists.id;
  }

  // List store media assets with filtering by status/alt/unused
  async getMedia(query: QueryMediaDto, tenantId?: string) {
    const targetTenantId = await this.resolveTenantId(tenantId);

    const where: Prisma.MediaAssetWhereInput = {
      tenantId: targetTenantId,
    };

    const and: Prisma.MediaAssetWhereInput[] = [];

    if (query.filter === 'noalt') {
      and.push({ OR: [{ alt: null }, { alt: '' }] });
    } else if (query.filter === 'unused') {
      where.usedIn = 0;
    }

    if (query.search?.trim()) {
      const s = query.search.trim();
      and.push({
        OR: [
          { name: { contains: s, mode: 'insensitive' } },
          { alt: { contains: s, mode: 'insensitive' } },
        ],
      });
    }

    if (and.length) where.AND = and;

    const page = query.page && query.page > 0 ? query.page : 1;
    const limit =
      query.limit && query.limit > 0 ? Math.min(query.limit, 100) : 30;
    const skip = (page - 1) * limit;

    const [assets, total, allCount, noAltCount, unusedCount, totalKb] =
      await Promise.all([
        this.prisma.mediaAsset.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip,
          take: limit,
        }),
        this.prisma.mediaAsset.count({ where }),
        this.prisma.mediaAsset.count({ where: { tenantId: targetTenantId } }),
        this.prisma.mediaAsset.count({
          where: {
            tenantId: targetTenantId,
            OR: [{ alt: null }, { alt: '' }],
          },
        }),
        this.prisma.mediaAsset.count({
          where: {
            tenantId: targetTenantId,
            usedIn: 0,
          },
        }),
        this.sumStorageKb(targetTenantId),
      ]);

    const limitKb = 10 * 1024 * 1024; // 10 GB
    const storagePercent = Math.min(100, Math.round((totalKb / limitKb) * 100));
    const meta = ResponseHelper.buildPaginationMeta(total, page, limit);

    // `data` keeps its { assets, pagination, counts, metrics } shape for existing
    // callers; the standard pagination meta is also sent alongside it.
    return {
      ...ResponseHelper.success(
        {
          assets,
          pagination: meta,
          counts: {
            all: allCount,
            noalt: noAltCount,
            unused: unusedCount,
          },
          metrics: {
            total: allCount,
            noAltCount,
            unusedCount,
            storageUsedFormatted: formatStorageKb(totalKb),
            storageLimitFormatted: '10 GB',
            storagePercent,
          },
        },
        'Media assets retrieved successfully',
      ),
      meta,
    };
  }

  // Total stored size (KB) of a tenant's media, summed in the database from the
  // human-readable `size` strings ("240 KB", "1.2 MB") without loading every row.
  private async sumStorageKb(tenantId: string): Promise<number> {
    try {
      const rows = await this.prisma.$queryRaw<
        Array<{ totalKb: number | null }>
      >`
        SELECT COALESCE(SUM(
          CASE upper(m[2])
            WHEN 'B' THEN m[1]::numeric / 1024
            WHEN 'KB' THEN m[1]::numeric
            WHEN 'MB' THEN m[1]::numeric * 1024
            WHEN 'GB' THEN m[1]::numeric * 1048576
            ELSE 0
          END
        ), 0)::float8 AS "totalKb"
        FROM (
          SELECT regexp_match(
            btrim("size"),
            '^([0-9]+[.]?[0-9]*|[.][0-9]+)[[:space:]]*(B|KB|MB|GB)$',
            'i'
          ) AS m
          FROM media_assets
          WHERE "tenantId" = ${tenantId} AND "size" IS NOT NULL
        ) parsed
        WHERE m IS NOT NULL
      `;
      const value = Number(rows[0]?.totalKb ?? 0);
      return Number.isFinite(value) ? value : 0;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'unknown error';
      this.logger.warn(`Could not compute media storage usage: ${message}`);
      return 0;
    }
  }

  // Create new media asset entry in database
  async createMedia(dto: CreateMediaDto, tenantId?: string) {
    const targetTenantId = await this.resolveTenantId(tenantId);

    const asset = await this.prisma.mediaAsset.create({
      data: {
        tenantId: targetTenantId,
        name: dto.name,
        url: dto.url,
        size: dto.size || '300 KB',
        dimensions: dto.dimensions || '1200×1600',
        alt: dto.alt,
      },
    });

    return ResponseHelper.created(asset, 'Media asset added successfully');
  }

  /** Upload an image file to Cloudinary and register it in the media library. */
  async uploadMediaFile(
    file: Express.Multer.File,
    alt?: string,
    tenantId?: string,
  ) {
    if (!file) {
      throw new BadRequestException('Image file is required');
    }
    if (!ALLOWED_IMAGE_TYPES.has(file.mimetype)) {
      throw new BadRequestException(
        'Only PNG, JPG, WebP, AVIF, or GIF images are allowed',
      );
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new BadRequestException('Image must be under 15MB');
    }

    const targetTenantId = await this.resolveTenantId(tenantId);
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: targetTenantId },
      select: { id: true, slug: true },
    });
    if (!tenant) {
      throw new NotFoundException('Store tenant context not found');
    }

    const baseName = (file.originalname || 'image')
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9-_]+/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 60)
      .replace(/^-|-$/g, '');

    const uploadResult = await this.storageService.uploadFile(file, {
      folder: `store/${tenant.slug || tenant.id}/media`,
      publicId: `${baseName || 'image'}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      overwrite: false,
      resourceType: 'image',
      tags: ['media-library', tenant.slug || tenant.id],
    });

    const sizeKb = Math.max(1, Math.round(uploadResult.bytes / 1024));
    const dimensions =
      uploadResult.width && uploadResult.height
        ? `${uploadResult.width}×${uploadResult.height}`
        : undefined;
    const displayName =
      file.originalname || `${baseName}.${uploadResult.format}`;

    try {
      const asset = await this.prisma.mediaAsset.create({
        data: {
          tenantId: targetTenantId,
          name: displayName,
          url: uploadResult.secureUrl || uploadResult.url,
          size: `${sizeKb} KB`,
          dimensions: dimensions || null,
          alt: alt?.trim() || null,
        },
      });

      this.logger.log(
        `Media uploaded [${asset.id}] for tenant [${targetTenantId}]`,
      );

      return ResponseHelper.created(asset, 'Image uploaded successfully');
    } catch (error) {
      await this.storageService
        .deleteFile(uploadResult.secureUrl || uploadResult.url)
        .catch(() => {});
      throw error;
    }
  }

  /** Bulk upload multiple images to Cloudinary and register them in the media library. */
  async uploadMediaFilesBulk(
    files: Express.Multer.File[] | undefined,
    tenantId?: string,
  ) {
    if (!Array.isArray(files) || files.length === 0) {
      throw new BadRequestException('At least one image file is required');
    }
    if (files.length > MAX_BULK_FILES) {
      throw new BadRequestException(
        `You can upload at most ${MAX_BULK_FILES} images per batch`,
      );
    }

    const targetTenantId = await this.resolveTenantId(tenantId);
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: targetTenantId },
      select: { id: true, slug: true },
    });
    if (!tenant) {
      throw new NotFoundException('Store tenant context not found');
    }

    const uploaded: Awaited<
      ReturnType<typeof this.prisma.mediaAsset.create>
    >[] = [];
    const failed: Array<{ name: string; reason: string }> = [];

    const uploadOne = async (file: Express.Multer.File, idx: number) => {
      const displayName = file.originalname || `image-${idx + 1}`;
      if (!ALLOWED_IMAGE_TYPES.has(file.mimetype)) {
        failed.push({
          name: displayName,
          reason: 'Only PNG, JPG, WebP, AVIF, or GIF images are allowed',
        });
        return;
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        failed.push({
          name: displayName,
          reason: 'Image must be under 15MB',
        });
        return;
      }

      const baseName = displayName
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-zA-Z0-9-_]+/g, '-')
        .replace(/-+/g, '-')
        .slice(0, 60)
        .replace(/^-|-$/g, '');

      let uploadedUrl: string | undefined;
      try {
        const uploadResult = await this.storageService.uploadFile(file, {
          folder: `store/${tenant.slug || tenant.id}/media`,
          publicId: `${baseName || 'image'}-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          overwrite: false,
          resourceType: 'image',
          tags: ['media-library', tenant.slug || tenant.id],
        });
        uploadedUrl = uploadResult.secureUrl || uploadResult.url;

        const sizeKb = Math.max(1, Math.round(uploadResult.bytes / 1024));
        const dimensions =
          uploadResult.width && uploadResult.height
            ? `${uploadResult.width}×${uploadResult.height}`
            : undefined;

        const asset = await this.prisma.mediaAsset.create({
          data: {
            tenantId: targetTenantId,
            name: displayName,
            url: uploadedUrl,
            size: `${sizeKb} KB`,
            dimensions: dimensions || null,
            alt: null,
          },
        });
        uploaded.push(asset);
      } catch (error: unknown) {
        if (uploadedUrl) {
          await this.storageService.deleteFile(uploadedUrl).catch(() => {});
        }
        const reason = error instanceof Error ? error.message : 'Upload failed';
        failed.push({ name: displayName, reason });
      }
    };

    // Bounded concurrency to avoid overwhelming Cloudinary or DB connections
    for (let i = 0; i < files.length; i += BULK_UPLOAD_CONCURRENCY) {
      const chunk = files.slice(i, i + BULK_UPLOAD_CONCURRENCY);
      await Promise.all(
        chunk.map((file, offset) => uploadOne(file, i + offset)),
      );
    }

    if (uploaded.length === 0) {
      throw new BadRequestException(
        failed[0]?.reason || 'None of the selected images could be uploaded',
      );
    }

    this.logger.log(
      `Bulk media upload for tenant [${targetTenantId}]: ${uploaded.length} uploaded, ${failed.length} failed`,
    );

    return ResponseHelper.created(
      {
        uploaded,
        failed,
        totalReceived: files.length,
        uploadedCount: uploaded.length,
        failedCount: failed.length,
      },
      failed.length > 0
        ? `${uploaded.length} uploaded, ${failed.length} failed`
        : `${uploaded.length} image${uploaded.length > 1 ? 's' : ''} uploaded successfully`,
    );
  }

  private async getTenantFolder(tenantId?: string) {
    const targetTenantId = await this.resolveTenantId(tenantId);
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: targetTenantId },
      select: { id: true, slug: true },
    });
    if (!tenant) {
      throw new NotFoundException('Store tenant context not found');
    }
    const key = tenant.slug || tenant.id;
    return { tenantId: tenant.id, key, folder: `store/${key}/media` };
  }

  /**
   * Step 1 of direct upload: validate files and hand back signed Cloudinary params
   * so the browser uploads straight to Cloudinary (no file bytes through this API).
   */
  async createUploadSignatures(dto: SignUploadDto, tenantId?: string) {
    const { key, folder } = await this.getTenantFolder(tenantId);

    const signatures = dto.files.map((file, idx) => {
      if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
        throw new BadRequestException(
          `${file.name}: only PNG, JPG, WebP, AVIF, or GIF images are allowed`,
        );
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        throw new BadRequestException(`${file.name}: image must be under 15MB`);
      }
      const baseName = (file.name || 'image')
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-zA-Z0-9-_]+/g, '-')
        .replace(/-+/g, '-')
        .slice(0, 60)
        .replace(/^-|-$/g, '');
      return this.storageService.createSignedUploadParams({
        folder,
        publicId: `${baseName || 'image'}-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        tags: ['media-library', key],
      });
    });

    return ResponseHelper.success({ signatures }, 'Upload signatures created');
  }

  /**
   * Step 2 of direct upload: record assets the browser already uploaded to Cloudinary.
   * URLs must point at this tenant's own Cloudinary folder.
   */
  async registerUploads(dto: RegisterUploadsDto, tenantId?: string) {
    const { tenantId: targetTenantId, folder } =
      await this.getTenantFolder(tenantId);
    const cloudName = this.storageService.getCloudName();
    const prefix = `https://res.cloudinary.com/${cloudName}/image/upload/`;

    const uploaded: Awaited<
      ReturnType<typeof this.prisma.mediaAsset.create>
    >[] = [];
    const failed: Array<{ name: string; reason: string }> = [];

    for (const item of dto.items) {
      try {
        if (!item.url.startsWith(prefix) || !item.url.includes(`/${folder}/`)) {
          throw new BadRequestException('Invalid image location');
        }
        if (item.bytes > MAX_UPLOAD_BYTES) {
          await this.storageService.deleteFile(item.url).catch(() => {});
          throw new BadRequestException('Image must be under 15MB');
        }
        const sizeKb = Math.max(1, Math.round(item.bytes / 1024));
        const asset = await this.prisma.mediaAsset.create({
          data: {
            tenantId: targetTenantId,
            name: item.name,
            url: item.url,
            size: `${sizeKb} KB`,
            dimensions:
              item.width && item.height ? `${item.width}×${item.height}` : null,
            alt: item.alt?.trim() || null,
          },
        });
        uploaded.push(asset);
      } catch (error: unknown) {
        failed.push({
          name: item.name,
          reason:
            error instanceof Error ? error.message : 'Registration failed',
        });
      }
    }

    return ResponseHelper.created(
      {
        uploaded,
        failed,
        totalReceived: dto.items.length,
        uploadedCount: uploaded.length,
        failedCount: failed.length,
      },
      failed.length > 0
        ? `${uploaded.length} uploaded, ${failed.length} failed`
        : `${uploaded.length} image${uploaded.length > 1 ? 's' : ''} uploaded successfully`,
    );
  }

  // Update media asset alt text or title
  async updateMedia(id: string, dto: UpdateMediaDto, tenantId?: string) {
    const targetTenantId = await this.resolveTenantId(tenantId);

    const existing = await this.prisma.mediaAsset.findFirst({
      where: { id, tenantId: targetTenantId },
    });

    if (!existing) {
      throw new NotFoundException('Media asset not found');
    }

    const updated = await this.prisma.mediaAsset.update({
      where: { id: existing.id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.alt !== undefined ? { alt: dto.alt } : {}),
      },
    });

    return ResponseHelper.success(updated, 'Media asset updated successfully');
  }

  // Delete a single asset from Cloudinary storage first, then from database
  private async removeAssetFromStorageAndDb(existing: {
    id: string;
    name: string;
    url: string;
    usedIn: number;
  }) {
    if (existing.usedIn > 0) {
      throw new BadRequestException(
        'Cannot delete: this media asset is currently in use',
      );
    }

    if (
      existing.url?.includes('cloudinary.com') ||
      existing.url?.includes('/upload/')
    ) {
      const resourceType =
        this.storageService.inferResourceType(existing.url) || 'image';
      const storageRes = await this.storageService.deleteFile(
        existing.url,
        resourceType,
      );
      if (
        storageRes.result &&
        storageRes.result !== 'ok' &&
        storageRes.result !== 'not found'
      ) {
        throw new BadRequestException(
          `Storage deletion failed (${storageRes.result})`,
        );
      }
    }

    await this.prisma.mediaAsset.delete({
      where: { id: existing.id },
    });
  }

  // Delete media asset (storage + database)
  async deleteMedia(id: string, tenantId?: string) {
    const targetTenantId = await this.resolveTenantId(tenantId);

    const existing = await this.prisma.mediaAsset.findFirst({
      where: { id, tenantId: targetTenantId },
    });

    if (!existing) {
      throw new NotFoundException('Media asset not found');
    }

    await this.removeAssetFromStorageAndDb(existing);

    return ResponseHelper.success(
      { id: existing.id },
      'Media asset deleted from storage and library',
    );
  }

  // Bulk delete media assets (storage + database)
  async deleteMediaBulk(ids: string[], tenantId?: string) {
    const targetTenantId = await this.resolveTenantId(tenantId);
    const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
    if (uniqueIds.length === 0) {
      throw new BadRequestException('At least one media asset ID is required');
    }

    const assets = await this.prisma.mediaAsset.findMany({
      where: { id: { in: uniqueIds }, tenantId: targetTenantId },
    });

    const deletedIds: string[] = [];
    const failed: Array<{ id: string; name: string; reason: string }> = [];

    for (const asset of assets) {
      try {
        await this.removeAssetFromStorageAndDb(asset);
        deletedIds.push(asset.id);
      } catch (err: unknown) {
        failed.push({
          id: asset.id,
          name: asset.name,
          reason: err instanceof Error ? err.message : 'Failed to delete asset',
        });
      }
    }

    if (deletedIds.length === 0 && failed.length > 0) {
      throw new BadRequestException(
        failed[0]?.reason || 'Could not delete selected media assets',
      );
    }

    return ResponseHelper.success(
      {
        deletedIds,
        failed,
        deletedCount: deletedIds.length,
        failedCount: failed.length,
      },
      failed.length > 0
        ? `${deletedIds.length} deleted, ${failed.length} failed`
        : `${deletedIds.length} image${deletedIds.length > 1 ? 's' : ''} deleted from storage and library`,
    );
  }
}
