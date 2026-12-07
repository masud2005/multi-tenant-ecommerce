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
import { ResponseHelper } from '../../../common/helpers/response.helper';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_BULK_FILES = 20;
const BULK_UPLOAD_CONCURRENCY = 4;
const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
]);

function parseSizeToKb(sizeStr: string | null | undefined): number {
  if (!sizeStr) return 0;
  const match = sizeStr.trim().match(/^([\d.]+)\s*(B|KB|MB|GB)$/i);
  if (!match) return 0;
  const val = Number(match[1]);
  if (!Number.isFinite(val)) return 0;
  const unit = match[2].toUpperCase();
  if (unit === 'B') return val / 1024;
  if (unit === 'KB') return val;
  if (unit === 'MB') return val * 1024;
  if (unit === 'GB') return val * 1024 * 1024;
  return 0;
}

function formatStorageKb(totalKb: number): string {
  if (totalKb >= 1024 * 1024) return `${(totalKb / (1024 * 1024)).toFixed(2)} GB`;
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

    if (query.filter === 'noalt') {
      where.OR = [{ alt: null }, { alt: '' }];
    } else if (query.filter === 'unused') {
      where.usedIn = 0;
    }

    if (query.search?.trim()) {
      const s = query.search.trim();
      where.name = { contains: s, mode: 'insensitive' };
    }

    const page = query.page && query.page > 0 ? query.page : 1;
    const limit = query.limit && query.limit > 0 ? query.limit : 30;
    const skip = (page - 1) * limit;

    const [assets, total, allCount, noAltCount, unusedCount, allSizes] = await Promise.all([
      this.prisma.mediaAsset.findMany({
        where,
        orderBy: { createdAt: 'desc' },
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
      this.prisma.mediaAsset.findMany({
        where: { tenantId: targetTenantId },
        select: { size: true },
      }),
    ]);

    const totalKb = allSizes.reduce((sum, item) => sum + parseSizeToKb(item.size), 0);
    const limitKb = 10 * 1024 * 1024; // 10 GB
    const storagePercent = Math.min(100, Math.round((totalKb / limitKb) * 100));

    return ResponseHelper.success(
      {
        assets,
        pagination: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        },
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
    );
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
      throw new BadRequestException('Image must be under 5MB');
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

    const uploaded: Awaited<ReturnType<typeof this.prisma.mediaAsset.create>>[] = [];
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
          reason: 'Image must be under 5MB',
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
        const reason =
          error instanceof Error ? error.message : 'Upload failed';
        failed.push({ name: displayName, reason });
      }
    };

    // Bounded concurrency to avoid overwhelming Cloudinary or DB connections
    for (let i = 0; i < files.length; i += BULK_UPLOAD_CONCURRENCY) {
      const chunk = files.slice(i, i + BULK_UPLOAD_CONCURRENCY);
      await Promise.all(chunk.map((file, offset) => uploadOne(file, i + offset)));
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

  // Delete media asset
  async deleteMedia(id: string, tenantId?: string) {
    const targetTenantId = await this.resolveTenantId(tenantId);

    const existing = await this.prisma.mediaAsset.findFirst({
      where: { id, tenantId: targetTenantId },
    });

    if (!existing) {
      throw new NotFoundException('Media asset not found');
    }

    await this.prisma.mediaAsset.delete({
      where: { id: existing.id },
    });

    if (
      existing.url?.includes('cloudinary.com') ||
      existing.url?.includes('/upload/')
    ) {
      const resourceType =
        this.storageService.inferResourceType(existing.url) || 'image';
      this.storageService
        .deleteFile(existing.url, resourceType)
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : 'cleanup failed';
          this.logger.warn(
            `Media DB deleted but Cloudinary cleanup failed for ${existing.id}: ${message}`,
          );
        });
    }

    return ResponseHelper.success(null, 'Media asset deleted successfully');
  }
}
