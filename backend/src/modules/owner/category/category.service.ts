import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { StorageService } from '../../../shared/storage/storage.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { ResponseHelper } from '../../../common/helpers/response.helper';
import {
  MANUAL_ORDER_BY,
  computeReorder,
} from '../../../common/helpers/reorder.helper';
import {
  ConflictException,
  NotFoundException,
} from '../../../common/exceptions/business.exception';

@Injectable()
export class CategoryService {
  private readonly logger = new Logger(CategoryService.name);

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

  // Create a new category or subcategory with image upload and rollback
  async create(
    dto: CreateCategoryDto,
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

    // Check if category with this slug already exists for the tenant
    const existingSlug = await this.prisma.category.findUnique({
      where: {
        tenantId_slug: {
          tenantId,
          slug,
        },
      },
    });

    if (existingSlug && !existingSlug.deletedAt) {
      throw new ConflictException(
        `Category with slug '${slug}' already exists in this store.`,
      );
    }

    // Legacy soft-deleted row still holds the slug: purge it so the slug is free again
    if (existingSlug?.deletedAt) {
      await this.purgeCategoryTree(existingSlug.id, tenantId);
    }

    let resolvedParentId: string | null = null;

    // If parentId is provided, validate parent category
    if (dto.parentId) {
      const parentCategory = await this.prisma.category.findFirst({
        where: {
          OR: [{ id: dto.parentId }, { slug: dto.parentId }],
          tenantId,
          deletedAt: null,
        },
      });

      if (!parentCategory) {
        throw new NotFoundException('Parent category');
      }

      resolvedParentId = parentCategory.id;

      // Check for duplicate subcategory name under the same parent
      const duplicateChild = await this.prisma.category.findFirst({
        where: {
          tenantId,
          parentId: resolvedParentId,
          name: dto.name,
        },
      });

      if (duplicateChild && !duplicateChild.deletedAt) {
        throw new ConflictException(
          `Subcategory with name '${dto.name}' already exists under this parent category.`,
        );
      }

      // Legacy soft-deleted subcategory still holds the (parent, name) pair
      if (duplicateChild?.deletedAt) {
        await this.purgeCategoryTree(duplicateChild.id, tenantId);
      }
    }

    let uploadedImageUrl: string | null = null;
    if (file) {
      const uploadResult = await this.storageService.uploadFile(file, {
        folder: 'categories',
      });
      uploadedImageUrl = uploadResult.secureUrl;
    }

    try {
      // New categories appear at the top of their siblings unless an order is given
      const order =
        dto.order ??
        (await this.topOrderAmongSiblings(tenantId, resolvedParentId));

      // Create the category in the database
      const category = await this.prisma.category.create({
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
          status: dto.status ?? 'published',
          isActive: dto.isActive ?? true,
          showInNav: dto.showInNav ?? true,
          order,
          parentId: resolvedParentId,
        },
        include: {
          parent: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
        },
      });

      return ResponseHelper.created(category, 'Category created successfully');
    } catch (error) {
      if (uploadedImageUrl) {
        await this.storageService
          .deleteFile(uploadedImageUrl)
          .catch((delErr) => {
            this.logger.error(
              `Rollback failed for uploaded category image: ${uploadedImageUrl}`,
              delErr,
            );
          });
      }
      throw error;
    }
  }

  // Update an existing category or subcategory with optional image upload and rollback
  async update(
    idOrSlug: string,
    dto: UpdateCategoryDto,
    file?: Express.Multer.File,
    tenantId?: string,
  ) {
    if (!tenantId) {
      throw new ConflictException(
        'Tenant could not be resolved from authenticated user token.',
      );
    }

    // Find existing category
    const category = await this.prisma.category.findFirst({
      where: {
        OR: [{ id: idOrSlug }, { slug: idOrSlug }],
        tenantId,
        deletedAt: null,
      },
    });

    if (!category) {
      throw new NotFoundException('Category');
    }

    // Slug conflict check
    let slug = category.slug;
    if (dto.slug) {
      slug = this.generateSlug(dto.slug);
    } else if (dto.name && !dto.slug && dto.name !== category.name) {
      slug = this.generateSlug(dto.name);
    }

    if (slug !== category.slug) {
      const existingSlug = await this.prisma.category.findFirst({
        where: {
          tenantId: category.tenantId,
          slug,
          id: { not: category.id },
        },
      });

      if (existingSlug && !existingSlug.deletedAt) {
        throw new ConflictException(
          `Category with slug '${slug}' already exists in this store.`,
        );
      }

      // Legacy soft-deleted row still holds the slug: purge it so the slug is free again
      if (existingSlug?.deletedAt) {
        await this.purgeCategoryTree(existingSlug.id, category.tenantId);
      }
    }

    // Validate parentId if provided
    let resolvedParentId: string | null | undefined = undefined;
    if (dto.parentId !== undefined) {
      if (dto.parentId === null || dto.parentId === '') {
        resolvedParentId = null;
      } else {
        if (dto.parentId === category.id || dto.parentId === category.slug) {
          throw new ConflictException('A category cannot be its own parent.');
        }

        const parentCategory = await this.prisma.category.findFirst({
          where: {
            OR: [{ id: dto.parentId }, { slug: dto.parentId }],
            tenantId: category.tenantId,
            deletedAt: null,
          },
        });

        if (!parentCategory) {
          throw new NotFoundException('Parent category');
        }

        resolvedParentId = parentCategory.id;
      }
    }

    let uploadedImageUrl: string | null = null;
    if (file) {
      const uploadResult = await this.storageService.uploadFile(file, {
        folder: 'categories',
      });
      uploadedImageUrl = uploadResult.secureUrl;
    }

    const oldImage = category.image;

    // Moving to a different parent: place it at the top of its new siblings
    let order: number | undefined = dto.order;
    if (
      order === undefined &&
      resolvedParentId !== undefined &&
      resolvedParentId !== category.parentId
    ) {
      order = await this.topOrderAmongSiblings(
        category.tenantId,
        resolvedParentId,
      );
    }

    try {
      // Update in database
      const updatedCategory = await this.prisma.category.update({
        where: { id: category.id },
        data: {
          name: dto.name ?? undefined,
          slug: slug !== category.slug ? slug : undefined,
          description:
            dto.description !== undefined ? dto.description : undefined,
          image:
            uploadedImageUrl !== null
              ? uploadedImageUrl
              : typeof dto.image === 'string'
                ? dto.image
                : undefined,
          seoTitle: dto.seoTitle !== undefined ? dto.seoTitle : undefined,
          seoDescription:
            dto.seoDescription !== undefined ? dto.seoDescription : undefined,
          status: dto.status !== undefined ? dto.status : undefined,
          isActive: dto.isActive !== undefined ? dto.isActive : undefined,
          showInNav: dto.showInNav !== undefined ? dto.showInNav : undefined,
          order,
          parentId:
            resolvedParentId !== undefined ? resolvedParentId : undefined,
        },
        include: {
          parent: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
          children: {
            where: { deletedAt: null },
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
          _count: {
            select: { products: true, children: true },
          },
        },
      });

      // If new image was uploaded and there was an old image, delete the old image
      if (uploadedImageUrl && oldImage && oldImage !== uploadedImageUrl) {
        await this.storageService.deleteFile(oldImage).catch((delErr) => {
          this.logger.warn(
            `Failed to delete old category image from storage: ${oldImage}`,
            delErr,
          );
        });
      }

      return ResponseHelper.success(
        updatedCategory,
        'Category updated successfully',
      );
    } catch (error) {
      if (uploadedImageUrl) {
        await this.storageService
          .deleteFile(uploadedImageUrl)
          .catch((delErr) => {
            this.logger.error(
              `Rollback failed for uploaded category image: ${uploadedImageUrl}`,
              delErr,
            );
          });
      }
      throw error;
    }
  }

  // Get all categories for a tenant (with fallback for public storefront)
  async findAll(tenantId?: string, storefront = false) {
    let targetTenantId = tenantId;
    if (!targetTenantId) {
      const defaultTenant = await this.prisma.tenant.findFirst({
        where: { deletedAt: null },
        orderBy: { createdAt: 'asc' },
      });
      targetTenantId = defaultTenant?.id;
    }

    if (!targetTenantId) {
      return ResponseHelper.success([], 'No categories found');
    }

    const categories = await this.prisma.category.findMany({
      where: {
        tenantId: targetTenantId,
        deletedAt: null,
        ...(storefront ? { isActive: true } : {}),
      },
      include: {
        parent: {
          select: {
            id: true,
            name: true,
            slug: true,
          },
        },
        children: {
          where: { deletedAt: null, ...(storefront ? { isActive: true } : {}) },
          include: {
            _count: {
              select: { products: true },
            },
          },
          orderBy: MANUAL_ORDER_BY,
        },
        _count: {
          select: { products: true, children: true },
        },
      },
      orderBy: MANUAL_ORDER_BY,
    });

    // Live product counts: main category by categoryId, subcategory by subcategoryId
    const productWhere = {
      tenantId: targetTenantId,
      deletedAt: null,
      ...(storefront ? { status: 'PUBLISHED' as const } : {}),
    };
    const [byCategory, bySubcategory] = await Promise.all([
      this.prisma.product.groupBy({
        by: ['categoryId'],
        where: productWhere,
        _count: { _all: true },
      }),
      this.prisma.product.groupBy({
        by: ['subcategoryId'],
        where: { ...productWhere, subcategoryId: { not: null } },
        _count: { _all: true },
      }),
    ]);
    const mainCounts = new Map(
      byCategory.map((r) => [r.categoryId, r._count._all]),
    );
    const subCounts = new Map(
      bySubcategory.map((r) => [r.subcategoryId as string, r._count._all]),
    );
    const countFor = (c: { id: string; parentId: string | null }) =>
      c.parentId ? (subCounts.get(c.id) ?? 0) : (mainCounts.get(c.id) ?? 0);

    return ResponseHelper.success(
      categories.map((c) => ({
        ...c,
        productCount: countFor(c),
        children: c.children.map((ch) => ({
          ...ch,
          productCount: countFor(ch),
        })),
      })),
      'Categories retrieved successfully',
    );
  }

  // Get single category details by ID or Slug
  async findOne(idOrSlug: string, tenantId?: string, storefront = false) {
    let targetTenantId = tenantId;
    if (!targetTenantId) {
      const defaultTenant = await this.prisma.tenant.findFirst({
        where: { deletedAt: null },
        orderBy: { createdAt: 'asc' },
      });
      targetTenantId = defaultTenant?.id;
    }

    if (!targetTenantId) {
      throw new NotFoundException('Category');
    }

    const category = await this.prisma.category.findFirst({
      where: {
        OR: [{ id: idOrSlug }, { slug: idOrSlug }],
        tenantId: targetTenantId,
        deletedAt: null,
        ...(storefront ? { isActive: true } : {}),
      },
      include: {
        parent: {
          select: {
            id: true,
            name: true,
            slug: true,
          },
        },
        children: {
          where: { deletedAt: null, ...(storefront ? { isActive: true } : {}) },
          orderBy: MANUAL_ORDER_BY,
        },
        _count: {
          select: { products: true, children: true },
        },
      },
    });

    if (!category) {
      throw new NotFoundException('Category');
    }

    return ResponseHelper.success(
      category,
      'Category details retrieved successfully',
    );
  }

  // Permanently delete a category together with all of its subcategories and images
  async remove(idOrSlug: string, tenantId?: string) {
    if (!tenantId) {
      throw new ConflictException(
        'Tenant could not be resolved from authenticated user token.',
      );
    }

    const category = await this.prisma.category.findFirst({
      where: {
        OR: [{ id: idOrSlug }, { slug: idOrSlug }],
        tenantId,
        deletedAt: null,
      },
      select: { id: true, name: true },
    });

    if (!category) {
      throw new NotFoundException('Category');
    }

    await this.purgeCategoryTree(category.id, tenantId, category.name);

    return ResponseHelper.success(
      null,
      'Category permanently deleted successfully',
    );
  }

  /**
   * Persist a drag & drop order. All ids must be siblings (same parent):
   * top-level categories are ordered among themselves, subcategories within
   * their own parent.
   */
  async reorder(ids: string[], tenantId?: string) {
    if (!tenantId) {
      throw new ConflictException(
        'Tenant could not be resolved from authenticated user token.',
      );
    }

    const requested = await this.prisma.category.findMany({
      where: {
        tenantId,
        deletedAt: null,
        OR: [{ id: { in: ids } }, { slug: { in: ids } }],
      },
      select: { parentId: true },
    });

    if (requested.length === 0) {
      throw new NotFoundException('Category');
    }

    const parentIds = new Set(requested.map((c) => c.parentId ?? null));
    if (parentIds.size > 1) {
      throw new ConflictException(
        'Categories can only be reordered among siblings of the same parent.',
      );
    }
    const parentId = requested[0].parentId ?? null;

    const scope = await this.prisma.category.findMany({
      where: { tenantId, deletedAt: null, parentId },
      select: { id: true, slug: true, order: true },
      orderBy: MANUAL_ORDER_BY,
    });

    const updates = computeReorder(scope, ids, 'categories');
    if (updates.length > 0) {
      await this.prisma.$transaction(
        updates.map((u) =>
          this.prisma.category.update({
            where: { id: u.id },
            data: { order: u.order },
          }),
        ),
      );
    }

    return ResponseHelper.success(
      { updated: updates.length },
      'Category order saved successfully',
    );
  }

  // Order value that puts a category at the top of its siblings
  private async topOrderAmongSiblings(
    tenantId: string,
    parentId: string | null,
  ): Promise<number> {
    const top = await this.prisma.category.aggregate({
      where: { tenantId, parentId, deletedAt: null },
      _min: { order: true },
    });
    return (top._min.order ?? 0) - 1;
  }

  // Collect the ids of a category and every descendant category
  private async collectCategoryTreeIds(
    rootId: string,
    tenantId: string,
  ): Promise<string[]> {
    const ids: string[] = [rootId];
    let frontier: string[] = [rootId];

    while (frontier.length > 0) {
      const children = await this.prisma.category.findMany({
        where: { tenantId, parentId: { in: frontier } },
        select: { id: true },
      });
      frontier = children.map((c) => c.id).filter((id) => !ids.includes(id));
      ids.push(...frontier);
    }

    return ids;
  }

  /**
   * Hard delete a category tree (the category + all descendants).
   * - Blocks if any live product still uses the category as its main category
   *   (Product.categoryId is a required FK with onDelete: Restrict).
   * - Purges previously soft-deleted products that still reference the tree,
   *   otherwise they would block the delete via the same FK.
   * - Products only using it as a subcategory are kept (subcategoryId -> NULL).
   * - Removes category images from storage after the DB commit succeeds.
   */
  private async purgeCategoryTree(
    rootId: string,
    tenantId: string,
    displayName?: string,
  ) {
    const ids = await this.collectCategoryTreeIds(rootId, tenantId);

    const liveProductCount = await this.prisma.product.count({
      where: { tenantId, deletedAt: null, categoryId: { in: ids } },
    });

    if (liveProductCount > 0) {
      const label = displayName ? `'${displayName}'` : 'this category';
      throw new ConflictException(
        `Cannot delete ${label}: ${liveProductCount} product${
          liveProductCount === 1 ? ' is' : 's are'
        } still assigned to it. Move or delete ${
          liveProductCount === 1 ? 'that product' : 'those products'
        } first.`,
      );
    }

    const images = await this.prisma.category.findMany({
      where: { id: { in: ids }, image: { not: null } },
      select: { image: true },
    });

    await this.prisma.$transaction([
      // Purge already soft-deleted products still pointing at this tree
      this.prisma.product.deleteMany({
        where: {
          tenantId,
          deletedAt: { not: null },
          categoryId: { in: ids },
        },
      }),
      // Children are cascaded by the self-relation, but delete explicitly for clarity
      this.prisma.category.deleteMany({
        where: { tenantId, id: { in: ids } },
      }),
    ]);

    const urls = images
      .map((c) => c.image)
      .filter((url): url is string => Boolean(url));
    if (urls.length > 0) {
      await this.storageService.deleteFiles(urls).catch((err) => {
        this.logger.warn(
          `Failed to delete category images from storage: ${urls.join(', ')}`,
          err,
        );
      });
    }
  }
}
