import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { StorageService } from '../../../shared/storage/storage.service';
import { CreateCollectionDto } from './dto/create-collection.dto';
import { UpdateCollectionDto } from './dto/update-collection.dto';
import { ResponseHelper } from '../../../common/helpers/response.helper';
import {
  MANUAL_ORDER_BY,
  computeReorder,
} from '../../../common/helpers/reorder.helper';
import {
  ConflictException,
  NotFoundException,
} from '../../../common/exceptions/business.exception';
import { CollectionType, Prisma } from '../../../../prisma/generated/client';
import { collectionProductsWhere } from '../product/product-listing.query';

@Injectable()
export class CollectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storageService: StorageService,
  ) {}

  // Helper to generate a URL-friendly slug from string
  private generateSlug(text: string): string {
    return text
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)+/g, '');
  }

  /**
   * Replace a manual collection's product list (ids in display order).
   * Every id must be a live product of this store.
   */
  private async replaceManualProducts(
    tx: Prisma.TransactionClient,
    tenantId: string,
    collectionId: string,
    productIds: string[],
  ) {
    const ids = Array.from(new Set(productIds));
    if (ids.length > 0) {
      const found = await tx.product.findMany({
        where: { id: { in: ids }, tenantId, deletedAt: null },
        select: { id: true },
      });
      if (found.length !== ids.length) {
        const have = new Set(found.map((p) => p.id));
        const missing = ids.filter((id) => !have.has(id));
        throw new NotFoundException(
          `Product(s) ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? '…' : ''}`,
        );
      }
    }
    await tx.productCollection.deleteMany({ where: { collectionId } });
    if (ids.length > 0) {
      await tx.productCollection.createMany({
        data: ids.map((productId, position) => ({
          productId,
          collectionId,
          position,
        })),
      });
    }
  }

  // Create a new collection with optional image upload and rollback support
  async create(
    dto: CreateCollectionDto,
    file?: Express.Multer.File,
    tenantId?: string,
  ) {
    if (!tenantId) {
      throw new ConflictException(
        'Tenant could not be resolved from authenticated user token.',
      );
    }

    // Verify tenant exists
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
    });
    if (!tenant) {
      throw new NotFoundException('Tenant');
    }

    // Generate or format slug
    const slug = dto.slug
      ? this.generateSlug(dto.slug)
      : this.generateSlug(dto.name);

    // Check if collection with this slug already exists for the tenant
    const existingCollection = await this.prisma.collection.findUnique({
      where: {
        tenantId_slug: {
          tenantId,
          slug,
        },
      },
    });

    if (existingCollection && !existingCollection.deletedAt) {
      throw new ConflictException(
        `Collection with slug '${slug}' already exists in this store.`,
      );
    }

    // Legacy soft-deleted row still holds the slug: purge it so the slug is free again
    if (existingCollection?.deletedAt) {
      await this.purgeCollection(
        existingCollection.id,
        existingCollection.image,
      );
    }

    // Upload image to storage if provided
    let uploadedImageUrl: string | undefined;
    if (file) {
      const uploadResult = await this.storageService.uploadFile(file, {
        folder: 'collections',
      });
      uploadedImageUrl = uploadResult.url;
    }

    try {
      // New collections appear at the top of the manual order unless an order is given
      let order = dto.order;
      if (order === undefined) {
        const top = await this.prisma.collection.aggregate({
          where: { tenantId, deletedAt: null },
          _min: { order: true },
        });
        order = (top._min.order ?? 0) - 1;
      }

      // Create collection (and its manual product list) in one transaction
      const collection = await this.prisma.$transaction(async (tx) => {
        const created = await tx.collection.create({
          data: {
            tenantId,
            name: dto.name,
            slug,
            description: dto.description,
            image:
              uploadedImageUrl ||
              (typeof dto.image === 'string' ? dto.image : undefined),
            seoTitle: dto.seoTitle,
            seoDescription: dto.seoDescription,
            type: dto.type ?? CollectionType.MANUAL,
            rule: dto.rule ?? undefined,
            isActive: dto.isActive ?? true,
            isFeatured: dto.isFeatured ?? false,
            order,
            startsAt: dto.startsAt ? new Date(dto.startsAt) : undefined,
            endsAt: dto.endsAt ? new Date(dto.endsAt) : undefined,
          },
        });
        if (
          created.type === CollectionType.MANUAL &&
          dto.productIds !== undefined
        ) {
          await this.replaceManualProducts(
            tx,
            tenantId,
            created.id,
            dto.productIds,
          );
        }
        return created;
      });

      return ResponseHelper.created(
        collection,
        'Collection created successfully',
      );
    } catch (error) {
      // Rollback uploaded image from storage if database operation fails
      if (uploadedImageUrl) {
        await this.storageService.deleteFile(uploadedImageUrl).catch(() => {});
      }
      throw error;
    }
  }

  // Update an existing collection with image replacement and cleanup
  async update(
    idOrSlug: string,
    dto: UpdateCollectionDto,
    file?: Express.Multer.File,
    tenantId?: string,
  ) {
    if (!tenantId) {
      throw new ConflictException(
        'Tenant could not be resolved from authenticated user token.',
      );
    }

    // Find collection by id or slug
    const collection = await this.prisma.collection.findFirst({
      where: {
        OR: [{ id: idOrSlug }, { slug: idOrSlug }],
        tenantId,
        deletedAt: null,
      },
    });

    if (!collection) {
      throw new NotFoundException('Collection');
    }

    // Check slug conflicts if slug or name changes
    let slug = collection.slug;
    if (dto.slug) {
      slug = this.generateSlug(dto.slug);
    } else if (dto.name && !dto.slug && dto.name !== collection.name) {
      slug = this.generateSlug(dto.name);
    }

    if (slug !== collection.slug) {
      const existingWithSlug = await this.prisma.collection.findFirst({
        where: {
          tenantId: collection.tenantId,
          slug,
          id: { not: collection.id },
        },
      });

      if (existingWithSlug && !existingWithSlug.deletedAt) {
        throw new ConflictException(
          `Collection with slug '${slug}' already exists in this store.`,
        );
      }

      // Legacy soft-deleted row still holds the slug: purge it so the slug is free again
      if (existingWithSlug?.deletedAt) {
        await this.purgeCollection(existingWithSlug.id, existingWithSlug.image);
      }
    }

    // Upload new image if provided
    let newImageUrl: string | undefined;
    if (file) {
      const uploadResult = await this.storageService.uploadFile(file, {
        folder: 'collections',
      });
      newImageUrl = uploadResult.url;
    }

    try {
      // Update collection (and its manual product list) in one transaction
      const updatedCollection = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.collection.update({
          where: { id: collection.id },
          data: {
            name: dto.name ?? undefined,
            slug: slug !== collection.slug ? slug : undefined,
            description:
              dto.description !== undefined ? dto.description : undefined,
            image:
              newImageUrl !== undefined
                ? newImageUrl
                : typeof dto.image === 'string'
                  ? dto.image
                  : undefined,
            seoTitle: dto.seoTitle !== undefined ? dto.seoTitle : undefined,
            seoDescription:
              dto.seoDescription !== undefined ? dto.seoDescription : undefined,
            type: dto.type ?? undefined,
            rule: dto.rule !== undefined ? dto.rule : undefined,
            isActive: dto.isActive !== undefined ? dto.isActive : undefined,
            isFeatured:
              dto.isFeatured !== undefined ? dto.isFeatured : undefined,
            order: dto.order !== undefined ? dto.order : undefined,
            startsAt: dto.startsAt ? new Date(dto.startsAt) : undefined,
            endsAt: dto.endsAt ? new Date(dto.endsAt) : undefined,
          },
        });
        if (
          updated.type === CollectionType.MANUAL &&
          dto.productIds !== undefined
        ) {
          await this.replaceManualProducts(
            tx,
            tenantId,
            updated.id,
            dto.productIds,
          );
        }
        return updated;
      });

      // Cleanup old image from storage if replaced
      if (newImageUrl && collection.image && collection.image !== newImageUrl) {
        this.storageService.deleteFile(collection.image).catch(() => {});
      }

      return ResponseHelper.success(
        updatedCollection,
        'Collection updated successfully',
      );
    } catch (error) {
      // Rollback newly uploaded image if database update fails
      if (newImageUrl) {
        await this.storageService.deleteFile(newImageUrl).catch(() => {});
      }
      throw error;
    }
  }

  // Get all collections for a tenant
  async findAll(tenantId?: string, storefront = false) {
    if (!tenantId) {
      return ResponseHelper.success([], 'No collections found');
    }

    const collections = await this.prisma.collection.findMany({
      where: {
        tenantId,
        deletedAt: null,
        ...(storefront
          ? {
              isActive: true,
              AND: [
                { OR: [{ startsAt: null }, { startsAt: { lte: new Date() } }] },
                { OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }] },
              ],
            }
          : {}),
      },
      include: {
        _count: {
          select: { products: true },
        },
      },
      orderBy: MANUAL_ORDER_BY,
    });

    // Live product count per collection (rule collections evaluated in the DB)
    const counts = await Promise.all(
      collections.map((c) =>
        this.prisma.product.count({
          where: {
            AND: [
              {
                tenantId,
                deletedAt: null,
                ...(storefront ? { status: 'PUBLISHED' as const } : {}),
              },
              collectionProductsWhere(c),
            ],
          },
        }),
      ),
    );

    return ResponseHelper.success(
      collections.map((c, i) => ({ ...c, productCount: counts[i] })),
      'Collections retrieved successfully',
    );
  }

  // Get single collection details by ID or Slug
  async findOne(idOrSlug: string, tenantId?: string, storefront = false) {
    if (!tenantId) {
      throw new NotFoundException('Collection');
    }
    const targetTenantId = tenantId;

    const collection = await this.prisma.collection.findFirst({
      where: {
        OR: [{ id: idOrSlug }, { slug: idOrSlug }],
        tenantId: targetTenantId,
        deletedAt: null,
        ...(storefront
          ? {
              isActive: true,
              AND: [
                { OR: [{ startsAt: null }, { startsAt: { lte: new Date() } }] },
                { OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }] },
              ],
            }
          : {}),
      },
      include: {
        products: {
          where: storefront
            ? {
                product: {
                  tenantId: targetTenantId,
                  status: 'PUBLISHED',
                  deletedAt: null,
                },
              }
            : undefined,
          include: {
            product: storefront
              ? { select: { id: true, slug: true, title: true } }
              : true,
          },
        },
        _count: {
          select: { products: true },
        },
      },
    });

    if (!collection) {
      throw new NotFoundException('Collection');
    }

    return ResponseHelper.success(
      collection,
      'Collection details retrieved successfully',
    );
  }

  // Hard delete a collection row (product links cascade, products stay) and its image
  private async purgeCollection(collectionId: string, image?: string | null) {
    await this.prisma.collection.delete({ where: { id: collectionId } });

    if (image) {
      await this.storageService.deleteFile(image).catch(() => {});
    }
  }

  // Permanently delete a collection and remove its image from storage
  async remove(idOrSlug: string, tenantId?: string) {
    if (!tenantId) {
      throw new ConflictException(
        'Tenant could not be resolved from authenticated user token.',
      );
    }

    const collection = await this.prisma.collection.findFirst({
      where: {
        OR: [{ id: idOrSlug }, { slug: idOrSlug }],
        tenantId,
        deletedAt: null,
      },
    });

    if (!collection) {
      throw new NotFoundException('Collection');
    }

    await this.purgeCollection(collection.id, collection.image);

    return ResponseHelper.success(
      null,
      'Collection permanently deleted successfully',
    );
  }

  // Persist a drag & drop order (full list or a filtered subset)
  async reorder(ids: string[], tenantId?: string) {
    if (!tenantId) {
      throw new ConflictException(
        'Tenant could not be resolved from authenticated user token.',
      );
    }

    const scope = await this.prisma.collection.findMany({
      where: { tenantId, deletedAt: null },
      select: { id: true, slug: true, order: true },
      orderBy: MANUAL_ORDER_BY,
    });

    const updates = computeReorder(scope, ids, 'collections');
    if (updates.length > 0) {
      await this.prisma.$transaction(
        updates.map((u) =>
          this.prisma.collection.update({
            where: { id: u.id },
            data: { order: u.order },
          }),
        ),
      );
    }

    return ResponseHelper.success(
      { updated: updates.length },
      'Collection order saved successfully',
    );
  }
}
