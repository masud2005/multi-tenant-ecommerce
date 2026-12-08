import {
  Prisma,
  StockMovementReason,
} from '../../../../prisma/generated/client';
import {
  StockEffects,
  StockService,
} from '../../../shared/stock/stock.service';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { StorageService } from '../../../shared/storage/storage.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { QueryProductDto } from './dto/query-product.dto';
import { ProductListingQuery, combine } from './product-listing.query';
import { ProductSearchSuggestion } from './product-search-suggestion';
import { toInputJson } from '../../../common/helpers/json.helper';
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
export class ProductService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storageService: StorageService,
    private readonly listingQuery: ProductListingQuery,
    private readonly searchSuggestion: ProductSearchSuggestion,
    private readonly stock: StockService,
  ) {}

  /**
   * Storefront view of products: pre-order applies only when the store has
   * pre-orders switched on, and stock below zero (units owed to pre-orders)
   * is shown as 0.
   */
  private async storefrontView<
    T extends {
      preorder: boolean;
      preorderNote?: string | null;
      variants?: Array<{ stock: number }>;
    },
  >(tenantId: string, products: T[]): Promise<T[]> {
    const preorders = await this.stock.preordersEnabled(tenantId);
    return products.map((p) => {
      const preorder = preorders && p.preorder;
      return {
        ...p,
        preorder,
        preorderNote: preorder ? (p.preorderNote ?? null) : null,
        ...(p.variants
          ? {
              variants: p.variants.map((v) => ({
                ...v,
                stock: Math.max(0, v.stock),
              })),
            }
          : {}),
      };
    });
  }

  // Create a new product with images, variants, collection associations, and rollback on failure
  async create(
    dto: CreateProductDto,
    files?: Express.Multer.File[],
    tenantId?: string,
  ) {
    let resolvedTenantId = tenantId;
    if (!resolvedTenantId) {
      const activeTenant = await this.prisma.tenant.findFirst({
        where: { deletedAt: null },
        orderBy: { createdAt: 'asc' },
      });
      resolvedTenantId = activeTenant?.id;
    }

    if (!resolvedTenantId) {
      throw new ConflictException(
        'Tenant could not be resolved from authenticated user token.',
      );
    }

    // 1. Verify tenant exists
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: resolvedTenantId },
    });
    if (!tenant) {
      throw new NotFoundException('Tenant');
    }

    // 2. Validate and resolve Category
    const category = await this.prisma.category.findFirst({
      where: {
        OR: [{ id: dto.categoryId }, { slug: dto.categoryId }],
        tenantId: resolvedTenantId,
        deletedAt: null,
      },
    });
    if (!category) {
      throw new NotFoundException('Category');
    }

    // 3. Validate and resolve Subcategory if provided
    let resolvedSubcategoryId: string | undefined = undefined;
    if (dto.subcategoryId) {
      const subcategory = await this.prisma.category.findFirst({
        where: {
          OR: [{ id: dto.subcategoryId }, { slug: dto.subcategoryId }],
          tenantId: resolvedTenantId,
          deletedAt: null,
        },
      });

      if (!subcategory) {
        throw new NotFoundException('Subcategory');
      }
      resolvedSubcategoryId = subcategory.id;
    }

    // 4. Validate and resolve Brand if provided
    let resolvedBrandId: string | undefined = undefined;
    if (dto.brandId) {
      const brand = await this.prisma.brand.findFirst({
        where: {
          OR: [{ id: dto.brandId }, { slug: dto.brandId }],
          tenantId: resolvedTenantId,
          deletedAt: null,
        },
      });

      if (!brand) {
        throw new NotFoundException('Brand');
      }
      resolvedBrandId = brand.id;
    }

    // 5. Generate and validate unique slug
    const slug = dto.slug
      ? this.generateSlug(dto.slug)
      : this.generateSlug(dto.title);

    const existingProduct = await this.prisma.product.findUnique({
      where: {
        tenantId_slug: {
          tenantId: resolvedTenantId,
          slug,
        },
      },
    });

    if (existingProduct && !existingProduct.deletedAt) {
      throw new ConflictException(
        `Product with slug '${slug}' already exists in this store.`,
      );
    }

    // Legacy soft-deleted row still holds the slug: purge it so the slug is free again
    if (existingProduct?.deletedAt) {
      await this.purgeProduct(existingProduct.id);
    }

    // 6. Validate Collection IDs if provided
    let validCollectionIds: string[] = [];
    if (dto.collectionIds && dto.collectionIds.length > 0) {
      const collections = await this.prisma.collection.findMany({
        where: {
          OR: [
            { id: { in: dto.collectionIds } },
            { slug: { in: dto.collectionIds } },
          ],
          tenantId: resolvedTenantId,
          deletedAt: null,
        },
        select: { id: true },
      });
      validCollectionIds = collections.map((c) => c.id);
    }

    // 7. Validate and Prepare Nested Variants
    const variantsData = [];
    if (dto.variants && dto.variants.length > 0) {
      const seenVariantCombos = new Set<string>();

      for (let idx = 0; idx < dto.variants.length; idx++) {
        const v = dto.variants[idx];
        const color = v.color.trim();
        const size = v.size.trim();
        const comboKey = `${color.toLowerCase()}__${size.toLowerCase()}`;

        if (seenVariantCombos.has(comboKey)) {
          throw new ConflictException(
            `Duplicate variant detected: Color '${color}' with Size '${size}'.`,
          );
        }
        seenVariantCombos.add(comboKey);

        const variantSku =
          v.sku?.trim() ||
          `${slug}-${this.generateSlug(color || 'std')}-${this.generateSlug(size || 'free')}-${idx + 1}`;

        variantsData.push({
          sku: variantSku,
          color,
          colorHex: v.colorHex?.trim() || undefined,
          size,
          price: v.price ?? dto.price,
          salePrice: v.salePrice !== undefined ? v.salePrice : dto.salePrice,
          stock: v.stock ?? 0,
          enabled: v.enabled ?? true,
          barcode: v.barcode?.trim() || undefined,
        });
      }
    } else {
      // Default single variant fallback for simple products
      variantsData.push({
        sku: `${slug}-std-free`,
        color: 'Standard',
        colorHex: '#000000',
        size: 'Free Size',
        price: dto.price,
        salePrice: dto.salePrice,
        stock: 10,
        enabled: true,
      });
    }

    // 8. Upload files to Cloudinary storage if provided
    const uploadedImageUrls: string[] = [];
    if (files && files.length > 0) {
      const uploadResults = await this.storageService.uploadFiles(files, {
        folder: 'products',
      });
      uploadedImageUrls.push(...uploadResults.map((r) => r.url));
    }

    // Combine explicit DTO images and uploaded image files
    const explicitImages: {
      url: string;
      alt?: string;
      isCover?: boolean;
      order?: number;
    }[] = [];
    if (Array.isArray(dto.images)) {
      dto.images.forEach((img, idx: number) => {
        if (typeof img === 'string' && img.trim().length > 0) {
          explicitImages.push({
            url: img.trim(),
            alt: dto.title,
            isCover: idx === 0,
            order: idx,
          });
        } else if (img && typeof img === 'object' && img.url) {
          explicitImages.push({
            url: String(img.url).trim(),
            alt: img.alt?.trim() || dto.title,
            isCover: img.isCover ?? idx === 0,
            order: img.order ?? idx,
          });
        }
      });
    }

    const uploadedImagesData = uploadedImageUrls.map((url, idx) => ({
      url,
      alt: dto.title,
      isCover: explicitImages.length === 0 && idx === 0,
      order: explicitImages.length + idx,
    }));

    const allImagesData = [...explicitImages, ...uploadedImagesData];

    // 9. Create Product in database with transaction rollback for Cloudinary storage
    try {
      // New products appear at the top of the manual order
      const top = await this.prisma.product.aggregate({
        where: { tenantId: resolvedTenantId, deletedAt: null },
        _min: { order: true },
      });

      const product = await this.prisma.product.create({
        data: {
          tenantId: resolvedTenantId,
          order: (top._min.order ?? 0) - 1,
          title: dto.title.trim(),
          slug,
          shortDescription: dto.shortDescription?.trim() || undefined,
          description: dto.description?.trim() || undefined,
          status: dto.status || 'DRAFT',
          price: dto.price,
          salePrice: dto.salePrice !== undefined ? dto.salePrice : undefined,
          cost: dto.cost ?? 0,
          weightGrams: dto.weightGrams ?? 0,
          preorder: dto.preorder ?? false,
          preorderNote: dto.preorderNote?.trim() || undefined,
          isNew: dto.isNew ?? false,
          isBestseller: dto.isBestseller ?? false,
          tags: dto.tags || [],
          specs: toInputJson(dto.specs),
          seoTitle: dto.seoTitle?.trim() || undefined,
          seoDescription: dto.seoDescription?.trim() || undefined,
          categoryId: category.id,
          subcategoryId: resolvedSubcategoryId,
          brandId: resolvedBrandId,

          images:
            allImagesData.length > 0
              ? {
                  create: allImagesData,
                }
              : undefined,

          variants: {
            create: variantsData,
          },

          collections:
            validCollectionIds.length > 0
              ? {
                  create: validCollectionIds.map((colId, index) => ({
                    collectionId: colId,
                    position: index,
                  })),
                }
              : undefined,
        },
        include: {
          category: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
          subcategory: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
          brand: {
            select: {
              id: true,
              name: true,
              slug: true,
              logo: true,
            },
          },
          images: {
            orderBy: { order: 'asc' },
          },
          variants: {
            where: { deletedAt: null },
            orderBy: { createdAt: 'asc' },
          },
          collections: {
            include: {
              collection: {
                select: {
                  id: true,
                  name: true,
                  slug: true,
                },
              },
            },
          },
          _count: {
            select: {
              variants: true,
              images: true,
              reviews: true,
            },
          },
        },
      });

      // Opening stock goes into the ledger, so every unit can be traced
      const opening = product.variants.filter((v) => v.stock !== 0);
      if (opening.length > 0) {
        await this.prisma.stockMovement.createMany({
          data: opening.map((v) => ({
            tenantId: resolvedTenantId,
            variantId: v.id,
            change: v.stock,
            stockBefore: 0,
            stockAfter: v.stock,
            reason: StockMovementReason.RECEIVED,
            ref: product.slug,
            note: 'Opening stock (product created)',
            by: 'Admin',
          })),
        });
      }

      return ResponseHelper.created(product, 'Product created successfully');
    } catch (error) {
      // Rollback uploaded files from storage if database creation fails
      if (uploadedImageUrls.length > 0) {
        await this.storageService
          .deleteFiles(uploadedImageUrls)
          .catch(() => {});
      }
      throw error;
    }
  }

  // Update an existing product with image upload, rollback, and cleanup
  async update(
    idOrSlug: string,
    dto: UpdateProductDto,
    files?: Express.Multer.File[],
    tenantId?: string,
  ) {
    let resolvedTenantId = tenantId;
    if (!resolvedTenantId) {
      const activeTenant = await this.prisma.tenant.findFirst({
        where: { deletedAt: null },
        orderBy: { createdAt: 'asc' },
      });
      resolvedTenantId = activeTenant?.id;
    }

    if (!resolvedTenantId) {
      throw new ConflictException(
        'Tenant could not be resolved from authenticated user token.',
      );
    }

    // 1. Find existing product
    const existingProduct = await this.prisma.product.findFirst({
      where: {
        OR: [{ id: idOrSlug }, { slug: idOrSlug }],
        tenantId: resolvedTenantId,
        deletedAt: null,
      },
      include: {
        images: true,
        variants: { where: { deletedAt: null } },
        collections: true,
      },
    });

    if (!existingProduct) {
      throw new NotFoundException('Product');
    }

    // 2. Validate category if updating
    let resolvedCategoryId = existingProduct.categoryId;
    if (dto.categoryId) {
      const cat = await this.prisma.category.findFirst({
        where: {
          OR: [{ id: dto.categoryId }, { slug: dto.categoryId }],
          tenantId: existingProduct.tenantId,
          deletedAt: null,
        },
      });
      if (!cat) {
        throw new NotFoundException('Category');
      }
      resolvedCategoryId = cat.id;
    }

    // 3. Validate subcategory if updating
    let resolvedSubcategoryId = existingProduct.subcategoryId;
    if (dto.subcategoryId !== undefined) {
      if (dto.subcategoryId === null || dto.subcategoryId === '') {
        resolvedSubcategoryId = null;
      } else {
        const subcat = await this.prisma.category.findFirst({
          where: {
            OR: [{ id: dto.subcategoryId }, { slug: dto.subcategoryId }],
            tenantId: existingProduct.tenantId,
            deletedAt: null,
          },
        });
        if (!subcat) {
          throw new NotFoundException('Subcategory');
        }
        resolvedSubcategoryId = subcat.id;
      }
    }

    // 4. Validate brand if updating
    let resolvedBrandId = existingProduct.brandId;
    if (dto.brandId !== undefined) {
      if (dto.brandId === null || dto.brandId === '') {
        resolvedBrandId = null;
      } else {
        const br = await this.prisma.brand.findFirst({
          where: {
            OR: [{ id: dto.brandId }, { slug: dto.brandId }],
            tenantId: existingProduct.tenantId,
            deletedAt: null,
          },
        });
        if (!br) {
          throw new NotFoundException('Brand');
        }
        resolvedBrandId = br.id;
      }
    }

    // 5. Validate slug uniqueness if slug or title changed
    let slug = existingProduct.slug;
    if (dto.slug) {
      slug = this.generateSlug(dto.slug);
    } else if (dto.title && !dto.slug && dto.title !== existingProduct.title) {
      slug = this.generateSlug(dto.title);
    }

    if (slug !== existingProduct.slug) {
      const conflict = await this.prisma.product.findFirst({
        where: {
          tenantId: existingProduct.tenantId,
          slug,
          id: { not: existingProduct.id },
        },
      });
      if (conflict && !conflict.deletedAt) {
        throw new ConflictException(
          `Product with slug '${slug}' already exists in this store.`,
        );
      }

      // Legacy soft-deleted row still holds the slug: purge it so the slug is free again
      if (conflict?.deletedAt) {
        await this.purgeProduct(conflict.id);
      }
    }

    // 6. Validate collection IDs if provided
    let validCollectionIds: string[] | undefined = undefined;
    if (dto.collectionIds !== undefined) {
      if (dto.collectionIds.length > 0) {
        const collections = await this.prisma.collection.findMany({
          where: {
            OR: [
              { id: { in: dto.collectionIds } },
              { slug: { in: dto.collectionIds } },
            ],
            tenantId: existingProduct.tenantId,
            deletedAt: null,
          },
          select: { id: true },
        });
        validCollectionIds = collections.map((c) => c.id);
      } else {
        validCollectionIds = [];
      }
    }

    // 7. Validate variants if provided
    let preparedVariants:
      | Array<
          Omit<Prisma.ProductVariantCreateWithoutProductInput, 'stock'> & {
            id?: string;
            stockBase?: number;
            stock: number;
          }
        >
      | undefined = undefined;
    if (dto.variants && dto.variants.length > 0) {
      preparedVariants = [];
      const seenVariantCombos = new Set<string>();

      for (let idx = 0; idx < dto.variants.length; idx++) {
        const v = dto.variants[idx];
        const color = v.color.trim();
        const size = v.size.trim();
        const comboKey = `${color.toLowerCase()}__${size.toLowerCase()}`;

        if (seenVariantCombos.has(comboKey)) {
          throw new ConflictException(
            `Duplicate variant detected: Color '${color}' with Size '${size}'.`,
          );
        }
        seenVariantCombos.add(comboKey);

        const variantSku =
          v.sku?.trim() ||
          `${slug}-${this.generateSlug(color || 'std')}-${this.generateSlug(size || 'free')}-${idx + 1}`;

        preparedVariants.push({
          id: v.id,
          stockBase: v.stockBase,
          sku: variantSku,
          color,
          colorHex: v.colorHex?.trim() || undefined,
          size,
          price: v.price ?? Number(existingProduct.price),
          salePrice: v.salePrice !== undefined ? v.salePrice : undefined,
          stock: v.stock ?? 0,
          enabled: v.enabled ?? true,
          barcode: v.barcode?.trim() || undefined,
        });
      }
    }

    // 8. Upload any new files to Cloudinary
    const uploadedImageUrls: string[] = [];
    if (files && files.length > 0) {
      const uploadResults = await this.storageService.uploadFiles(files, {
        folder: 'products',
      });
      uploadedImageUrls.push(...uploadResults.map((r) => r.url));
    }

    // Prepare images to retain, add, and clean up
    let finalImagesToSet:
      | Prisma.ProductImageCreateWithoutProductInput[]
      | undefined = undefined;
    let imagesToDeleteFromStorage: string[] = [];

    if (files?.length || dto.images !== undefined) {
      const baseImages: {
        url: string;
        alt?: string;
        isCover?: boolean;
        order?: number;
      }[] = [];
      if (Array.isArray(dto.images)) {
        dto.images.forEach((img, idx: number) => {
          if (typeof img === 'string' && img.trim().length > 0) {
            baseImages.push({
              url: img.trim(),
              alt: dto.title || existingProduct.title,
              isCover: idx === 0,
              order: idx,
            });
          } else if (img && typeof img === 'object' && img.url) {
            baseImages.push({
              url: String(img.url).trim(),
              alt: img.alt?.trim() || dto.title || existingProduct.title,
              isCover: img.isCover ?? idx === 0,
              order: img.order ?? idx,
            });
          }
        });
      } else if (!files?.length && dto.images === undefined) {
        baseImages.push(
          ...existingProduct.images.map((img) => ({
            url: img.url,
            alt: img.alt || existingProduct.title,
            isCover: img.isCover,
            order: img.order,
          })),
        );
      } else if (files?.length && dto.images === undefined) {
        // If uploading new files without explicitly specifying images, keep existing ones
        baseImages.push(
          ...existingProduct.images.map((img) => ({
            url: img.url,
            alt: img.alt || existingProduct.title,
            isCover: img.isCover,
            order: img.order,
          })),
        );
      }

      const newUploadedData = uploadedImageUrls.map((url, idx) => ({
        url,
        alt: dto.title || existingProduct.title,
        isCover: baseImages.length === 0 && idx === 0,
        order: baseImages.length + idx,
      }));

      finalImagesToSet = [...baseImages, ...newUploadedData];

      // Identify images removed by user to delete from Cloudinary
      const currentKeepUrls = new Set(finalImagesToSet.map((i) => i.url));
      imagesToDeleteFromStorage = existingProduct.images
        .map((i) => i.url)
        .filter((url) => !currentKeepUrls.has(url));
    }

    // 9. Update product in DB with transaction
    const stockEffects = new StockEffects();
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.product.update({
          where: { id: existingProduct.id },
          data: {
            title: dto.title?.trim() ?? undefined,
            slug: slug !== existingProduct.slug ? slug : undefined,
            shortDescription:
              dto.shortDescription !== undefined
                ? dto.shortDescription?.trim()
                : undefined,
            description:
              dto.description !== undefined
                ? dto.description?.trim()
                : undefined,
            status: dto.status ?? undefined,
            price: dto.price !== undefined ? dto.price : undefined,
            salePrice: dto.salePrice !== undefined ? dto.salePrice : undefined,
            cost: dto.cost !== undefined ? dto.cost : undefined,
            weightGrams:
              dto.weightGrams !== undefined ? dto.weightGrams : undefined,
            preorder: dto.preorder !== undefined ? dto.preorder : undefined,
            preorderNote:
              dto.preorderNote !== undefined
                ? dto.preorderNote.trim() || null
                : undefined,
            isNew: dto.isNew !== undefined ? dto.isNew : undefined,
            isBestseller:
              dto.isBestseller !== undefined ? dto.isBestseller : undefined,
            tags: dto.tags !== undefined ? dto.tags : undefined,
            specs: dto.specs !== undefined ? toInputJson(dto.specs) : undefined,
            seoTitle:
              dto.seoTitle !== undefined ? dto.seoTitle?.trim() : undefined,
            seoDescription:
              dto.seoDescription !== undefined
                ? dto.seoDescription?.trim()
                : undefined,
            categoryId: resolvedCategoryId,
            subcategoryId: resolvedSubcategoryId,
            brandId: resolvedBrandId,
          },
        });

        // Update product images if changed
        if (finalImagesToSet !== undefined) {
          await tx.productImage.deleteMany({
            where: { productId: existingProduct.id },
          });

          if (finalImagesToSet.length > 0) {
            await tx.productImage.createMany({
              data: finalImagesToSet.map((img) => ({
                productId: existingProduct.id,
                url: img.url,
                alt: img.alt,
                isCover: img.isCover,
                order: img.order,
              })),
            });
          }
        }

        // Update collection relations if provided
        if (validCollectionIds !== undefined) {
          await tx.productCollection.deleteMany({
            where: { productId: existingProduct.id },
          });

          if (validCollectionIds.length > 0) {
            await tx.productCollection.createMany({
              data: validCollectionIds.map((colId, index) => ({
                productId: existingProduct.id,
                collectionId: colId,
                position: index,
              })),
            });
          }
        }

        // Update variants if provided
        // Variants are updated in place (never deleted and re-created), so
        // order items, the stock ledger and carts keep pointing at them.
        if (preparedVariants && preparedVariants.length > 0) {
          await this.syncVariants(
            tx,
            existingProduct.id,
            existingProduct.tenantId,
            preparedVariants,
            stockEffects,
          );
        }
      });
      this.stock.flushLater(stockEffects);

      // Cleanup deleted images from Cloudinary storage asynchronously
      if (imagesToDeleteFromStorage.length > 0) {
        this.storageService
          .deleteFiles(imagesToDeleteFromStorage)
          .catch(() => {});
      }

      return this.findOne(existingProduct.id, tenantId);
    } catch (error) {
      // Rollback newly uploaded images from Cloudinary if update failed
      if (uploadedImageUrls.length > 0) {
        await this.storageService
          .deleteFiles(uploadedImageUrls)
          .catch(() => {});
      }
      throw error;
    }
  }

  // Get all products with filters, search, and pagination
  async findAll(
    query?: QueryProductDto,
    tenantId?: string,
    storefront = false,
  ) {
    let resolvedTenantId = tenantId;
    if (!resolvedTenantId) {
      const activeTenant = await this.prisma.tenant.findFirst({
        where: { deletedAt: null },
        orderBy: { createdAt: 'asc' },
      });
      resolvedTenantId = activeTenant?.id;
    }

    if (!resolvedTenantId) {
      return ResponseHelper.paginated(
        [],
        ResponseHelper.buildPaginationMeta(0, 1, query?.limit ?? 50),
        'Products retrieved successfully',
      );
    }

    const q: QueryProductDto = query ?? {};
    const page = q.page && q.page > 0 ? Math.floor(q.page) : 1;
    const limit = Math.min(
      100,
      q.limit && q.limit > 0 ? Math.floor(q.limit) : 50,
    );

    let listing = await this.listingQuery.build(
      resolvedTenantId,
      q,
      storefront,
    );
    let where = combine(listing);
    let total = await this.prisma.product.count({ where });

    // Storefront search with no hits: retry once with a typo-corrected query
    let suggestion: string | null = null;
    // (only when the words themselves match nothing, not when filters exclude everything)
    if (
      storefront &&
      q.search &&
      total === 0 &&
      (await this.prisma.product.count({
        where: combine({ scope: listing.scope }),
      })) === 0
    ) {
      suggestion = await this.searchSuggestion.suggest(
        resolvedTenantId,
        q.search,
      );
      if (suggestion) {
        listing = await this.listingQuery.build(
          resolvedTenantId,
          q,
          storefront,
          suggestion,
        );
        where = combine(listing);
        total = await this.prisma.product.count({ where });
      }
    }

    const products = await this.prisma.product.findMany({
      where,
      omit: {
        cost: storefront,
        searchText: true,
        tagsText: true,
      },
      include: {
        category: {
          select: {
            id: true,
            name: true,
            slug: true,
          },
        },
        subcategory: {
          select: {
            id: true,
            name: true,
            slug: true,
          },
        },
        brand: {
          select: {
            id: true,
            name: true,
            slug: true,
            logo: true,
            order: true,
          },
        },
        images: {
          orderBy: { order: 'asc' },
        },
        variants: {
          where: { deletedAt: null },
          orderBy: { createdAt: 'asc' },
        },
        collections: {
          include: {
            collection: {
              select: {
                id: true,
                name: true,
                slug: true,
              },
            },
          },
        },
        _count: {
          select: {
            variants: true,
            images: true,
            reviews: true,
          },
        },
      },
      orderBy: this.listingQuery.orderBy(q),
      skip: (page - 1) * limit,
      take: limit,
    });

    // Admin tabs: counts per status for the current search / filters
    let statusCounts: Record<string, number> | undefined;
    if (!storefront) {
      const grouped = await this.prisma.product.groupBy({
        by: ['status'],
        where: combine({
          ...listing,
          scope: listing.scope.filter((c) => !('status' in c)),
        }),
        _count: { _all: true },
      });
      statusCounts = { all: 0, PUBLISHED: 0, DRAFT: 0, ARCHIVED: 0 };
      grouped.forEach((g) => {
        statusCounts![g.status] = g._count._all;
        statusCounts!.all += g._count._all;
      });
    }

    const data = storefront
      ? await this.storefrontView(resolvedTenantId, products)
      : products;

    return ResponseHelper.paginated(
      data,
      {
        ...ResponseHelper.buildPaginationMeta(total, page, limit),
        ...(suggestion ? { suggestion } : {}),
        ...(statusCounts ? { statusCounts } : {}),
      },
      'Products retrieved successfully',
    );
  }

  // Facet counts for the storefront filter panel (same params as findAll)
  async facets(query: QueryProductDto, tenantId: string, storefront = true) {
    // Same typo correction as findAll, so facets describe the results shown
    let searchOverride: string | undefined;
    if (storefront && query.search) {
      const scope = await this.listingQuery.build(tenantId, query, storefront);
      const hits = await this.prisma.product.count({
        where: combine({ scope: scope.scope }),
      });
      if (hits === 0) {
        searchOverride =
          (await this.searchSuggestion.suggest(tenantId, query.search)) ??
          undefined;
      }
    }
    const data = await this.listingQuery.facets(
      tenantId,
      query,
      storefront,
      searchOverride,
    );
    return ResponseHelper.success(
      data,
      'Product facets retrieved successfully',
    );
  }

  // Get single product details by ID or Slug
  async findOne(idOrSlug: string, tenantId?: string, storefront = false) {
    if (!tenantId) {
      throw new NotFoundException('Product');
    }

    const product = await this.prisma.product.findFirst({
      where: {
        OR: [{ id: idOrSlug }, { slug: idOrSlug }],
        tenantId,
        deletedAt: null,
        ...(storefront ? { status: 'PUBLISHED' } : {}),
      },
      include: {
        category: {
          select: {
            id: true,
            name: true,
            slug: true,
          },
        },
        subcategory: {
          select: {
            id: true,
            name: true,
            slug: true,
          },
        },
        brand: {
          select: {
            id: true,
            name: true,
            slug: true,
            logo: true,
          },
        },
        images: {
          orderBy: { order: 'asc' },
        },
        variants: {
          where: storefront
            ? { deletedAt: null, enabled: true }
            : { deletedAt: null },
          orderBy: { createdAt: 'asc' },
        },
        collections: {
          include: {
            collection: {
              select: {
                id: true,
                name: true,
                slug: true,
              },
            },
          },
        },
        reviews: {
          where: storefront
            ? { status: 'PUBLISHED', deletedAt: null }
            : undefined,
          take: 10,
          orderBy: { createdAt: 'desc' },
        },
        _count: {
          select: {
            variants: true,
            images: true,
            reviews: true,
          },
        },
      },
    });

    if (!product) {
      throw new NotFoundException('Product');
    }

    const result = storefront
      ? {
          ...(await this.storefrontView(tenantId, [product]))[0],
          cost: undefined,
        }
      : product;
    return ResponseHelper.success(
      result,
      'Product details retrieved successfully',
    );
  }

  /**
   * Bring a product's variants in line with the editor: existing variants are
   * matched by color + size (or by id when renamed) and updated in place, new
   * ones are created, removed ones are soft-deleted. Stock edits go through the
   * stock ledger; with stockBase only the editor's difference is applied, so
   * sales made while the editor was open are kept.
   */
  private async syncVariants(
    tx: Prisma.TransactionClient,
    productId: string,
    tenantId: string,
    prepared: Array<
      Omit<Prisma.ProductVariantCreateWithoutProductInput, 'stock'> & {
        id?: string;
        stockBase?: number;
        stock: number;
      }
    >,
    effects: StockEffects,
  ) {
    const key = (color: string, size: string) =>
      `${color.trim().toLowerCase()}__${size.trim().toLowerCase()}`;
    const current = await tx.productVariant.findMany({ where: { productId } });
    const byKey = new Map(current.map((v) => [key(v.color, v.size), v]));
    const byId = new Map(current.map((v) => [v.id, v]));
    const wantedKeys = new Set(prepared.map((v) => key(v.color, v.size)));
    const kept = new Set<string>();

    for (const v of prepared) {
      const { id, stockBase, stock, ...fields } = v;
      let row = byKey.get(key(v.color, v.size));
      if (!row && id) {
        // Renamed variant: keep its identity unless its old combo is still wanted
        const candidate = byId.get(id);
        if (
          candidate &&
          !kept.has(candidate.id) &&
          !wantedKeys.has(key(candidate.color, candidate.size))
        ) {
          row = candidate;
        }
      }

      if (row) {
        kept.add(row.id);
        await tx.productVariant.update({
          where: { id: row.id },
          data: {
            sku: fields.sku,
            color: fields.color,
            colorHex: fields.colorHex ?? null,
            size: fields.size,
            price: fields.price,
            salePrice: fields.salePrice ?? null,
            enabled: fields.enabled ?? true,
            barcode: fields.barcode ?? null,
            deletedAt: null,
          },
        });
        const revived = row.deletedAt !== null;
        const delta =
          stockBase !== undefined && !revived
            ? stock - stockBase
            : stock - row.stock;
        if (delta !== 0) {
          await this.stock.change(
            tx,
            {
              tenantId,
              variantId: row.id,
              delta,
              reason: StockMovementReason.CORRECTION,
              note: revived
                ? 'Variant restored in product editor'
                : 'Stock edited in product editor',
              by: 'Admin',
            },
            effects,
          );
        }
      } else {
        const created = await tx.productVariant.create({
          data: { ...fields, stock: 0, productId },
        });
        kept.add(created.id);
        if (stock !== 0) {
          await this.stock.change(
            tx,
            {
              tenantId,
              variantId: created.id,
              delta: stock,
              reason: StockMovementReason.RECEIVED,
              note: 'Opening stock (variant added)',
              by: 'Admin',
            },
            effects,
          );
        }
      }
    }

    const removed = current.filter((v) => !kept.has(v.id) && !v.deletedAt);
    if (removed.length > 0) {
      await tx.productVariant.updateMany({
        where: { id: { in: removed.map((v) => v.id) } },
        data: { deletedAt: new Date(), enabled: false },
      });
    }
  }

  /**
   * Persist a drag & drop order. The manual order is one list per store, so
   * every listing (all products, a category, a collection, a brand...) shows
   * products in the same relative order. `ids` may be a filtered subset: those
   * products are rearranged inside the slots they occupy.
   */
  async reorder(ids: string[], tenantId?: string) {
    if (!tenantId) {
      throw new ConflictException(
        'Tenant could not be resolved from authenticated user token.',
      );
    }

    const scope = await this.prisma.product.findMany({
      where: { tenantId, deletedAt: null },
      select: { id: true, slug: true, order: true },
      orderBy: MANUAL_ORDER_BY,
    });

    const updates = computeReorder(scope, ids, 'products');
    if (updates.length > 0) {
      await this.prisma.$transaction(
        updates.map((u) =>
          this.prisma.product.update({
            where: { id: u.id },
            data: { order: u.order },
          }),
        ),
      );
    }

    return ResponseHelper.success(
      { updated: updates.length },
      'Product order saved successfully',
    );
  }

  // Permanently delete a product and clean up its images from storage
  async remove(idOrSlug: string, tenantId?: string) {
    if (!tenantId) {
      throw new ConflictException(
        'Tenant could not be resolved from authenticated user token.',
      );
    }

    const product = await this.prisma.product.findFirst({
      where: {
        OR: [{ id: idOrSlug }, { slug: idOrSlug }],
        tenantId,
        deletedAt: null,
      },
      select: { id: true },
    });

    if (!product) {
      throw new NotFoundException('Product');
    }

    await this.purgeProduct(product.id);

    return ResponseHelper.success(
      null,
      'Product permanently deleted successfully',
    );
  }

  /**
   * Hard delete a product row.
   * DB relations take care of the rest:
   * - images, variants (+ inventory), collection links, reviews, cart & wishlist items: Cascade
   * - order items: productId / variantId -> NULL (title, sku, price, image are snapshotted)
   * Images still referenced by an order item snapshot are kept in storage so
   * order history does not show broken images.
   */
  private async purgeProduct(productId: string) {
    const images = await this.prisma.productImage.findMany({
      where: { productId },
      select: { url: true },
    });
    const urls = images.map((img) => img.url);

    const usedByOrders = urls.length
      ? await this.prisma.orderItem.findMany({
          where: { image: { in: urls } },
          select: { image: true },
          distinct: ['image'],
        })
      : [];
    const keep = new Set(usedByOrders.map((o) => o.image));

    await this.prisma.product.delete({ where: { id: productId } });

    const removable = urls.filter((url) => !keep.has(url));
    if (removable.length > 0) {
      await this.storageService.deleteFiles(removable).catch(() => {});
    }
  }

  // Helper to format text into URL-friendly slug
  private generateSlug(text: string): string {
    return text
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)+/g, '');
  }
}
