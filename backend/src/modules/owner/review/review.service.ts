import { Prisma } from '../../../../prisma/generated/client';
import type { AuthUser } from '../../../common/decorators/current-user.decorator';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  CreateOwnerReviewDto,
  OwnerReviewQueryDto,
  ReplyReviewDto,
  UpdateOwnerReviewDto,
  UpdateReviewStatusDto,
} from './dto';
import { ReviewStatus } from '../../../../prisma/generated/client';
import { ResponseHelper } from '../../../common/helpers/response.helper';
import { syncProductReviewAggregates } from '../../../common/helpers/product-review-stats.helper';

@Injectable()
export class ReviewService {
  private readonly logger = new Logger(ReviewService.name);

  constructor(private readonly prisma: PrismaService) {}

  private async resolveTenantId(tenantId?: string): Promise<string> {
    if (tenantId && tenantId.length > 10) {
      const exists = await this.prisma.tenant.findUnique({
        where: { id: tenantId },
      });
      if (exists) return exists.id;
    }

    const defaultTenant = await this.prisma.tenant.findFirst({
      where: { deletedAt: null },
      orderBy: { createdAt: 'asc' },
    });

    if (!defaultTenant) {
      throw new NotFoundException('Store tenant context not found');
    }

    return defaultTenant.id;
  }

  async getReviews(query: OwnerReviewQueryDto, tenantId?: string) {
    const targetTenantId = await this.resolveTenantId(tenantId);

    // A reply counts only when it has text (same rule as the stats below)
    const hasReplyWhere: Prisma.ReviewWhereInput = {
      NOT: [{ reply: null }, { reply: '' }],
    };
    const noReplyWhere: Prisma.ReviewWhereInput = {
      OR: [{ reply: null }, { reply: '' }],
    };

    // Every filter except the reply tab: the tab counters use this
    const baseWhere: Prisma.ReviewWhereInput = {
      tenantId: targetTenantId,
      deletedAt: null,
    };

    if (query.rating && query.rating >= 1 && query.rating <= 5) {
      baseWhere.rating = query.rating;
    }

    if (query.productId) {
      baseWhere.productId = query.productId;
    }

    if (query.withPhotosOnly) {
      baseWhere.photos = { isEmpty: false };
    }

    if (query.search?.trim()) {
      const s = query.search.trim();
      baseWhere.OR = [
        { author: { contains: s, mode: 'insensitive' } },
        { title: { contains: s, mode: 'insensitive' } },
        { body: { contains: s, mode: 'insensitive' } },
        { product: { title: { contains: s, mode: 'insensitive' } } },
      ];
    }

    const where: Prisma.ReviewWhereInput =
      typeof query.hasReply === 'boolean'
        ? {
            AND: [baseWhere, query.hasReply ? hasReplyWhere : noReplyWhere],
          }
        : baseWhere;

    const page = query.page && query.page > 0 ? query.page : 1;
    const limit = query.limit && query.limit > 0 ? query.limit : 20;
    const skip = (page - 1) * limit;

    const sortBy = query.sortBy || 'createdAt';
    const sortOrder = query.sortOrder || 'desc';
    // id tiebreaker keeps paging deterministic
    const orderBy: Prisma.ReviewOrderByWithRelationInput[] = [
      { [sortBy]: sortOrder },
      { id: sortOrder },
    ];

    const publishedWhere: Prisma.ReviewWhereInput = {
      tenantId: targetTenantId,
      deletedAt: null,
      status: ReviewStatus.PUBLISHED,
    };

    const [
      reviews,
      total,
      ratingGroups,
      repliedCount,
      withPhotosCount,
      tabAll,
      tabReplied,
    ] = await Promise.all([
      this.prisma.review.findMany({
        where,
        include: {
          product: {
            select: {
              id: true,
              title: true,
              slug: true,
              images: {
                orderBy: [{ isCover: 'desc' }, { order: 'asc' }],
                take: 4,
                select: { url: true, isCover: true, order: true },
              },
              price: true,
              salePrice: true,
            },
          },
          customer: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
            },
          },
        },
        orderBy,
        skip,
        take: limit,
      }),
      this.prisma.review.count({ where }),
      // Store-wide published stats via aggregates (no row loading)
      this.prisma.review.groupBy({
        by: ['rating'],
        where: publishedWhere,
        _count: { _all: true },
      }),
      this.prisma.review.count({
        where: { AND: [publishedWhere, hasReplyWhere] },
      }),
      this.prisma.review.count({
        where: { ...publishedWhere, photos: { isEmpty: false } },
      }),
      // Reply-tab counters: ignore the reply tab, honor search/filters
      this.prisma.review.count({ where: baseWhere }),
      this.prisma.review.count({
        where: { AND: [baseWhere, hasReplyWhere] },
      }),
    ]);

    const distribution: Record<number, number> = {
      5: 0,
      4: 0,
      3: 0,
      2: 0,
      1: 0,
    };
    let totalScore = 0;
    let totalPublished = 0;

    ratingGroups.forEach((g) => {
      const star = Math.min(5, Math.max(1, g.rating));
      const n = g._count._all;
      distribution[star] = (distribution[star] || 0) + n;
      totalScore += star * n;
      totalPublished += n;
    });

    const averageRating =
      totalPublished > 0 ? Number((totalScore / totalPublished).toFixed(1)) : 0;

    const counts = {
      all: tabAll,
      replied: tabReplied,
      pending: Math.max(0, tabAll - tabReplied),
    };
    const meta = ResponseHelper.buildPaginationMeta(total, page, limit);

    return {
      ...ResponseHelper.success(
        {
          reviews,
          stats: {
            totalReviews: totalPublished,
            averageRating,
            distribution,
            repliedCount,
            pendingReplyCount: Math.max(0, totalPublished - repliedCount),
            withPhotosCount,
          },
          counts,
          pagination: {
            ...meta,
            totalPages: meta.totalPages || 1,
          },
        },
        'Store reviews retrieved successfully',
      ),
      meta: { ...meta, counts },
    };
  }

  async getReviewById(id: string, tenantId?: string) {
    const targetTenantId = await this.resolveTenantId(tenantId);

    const review = await this.prisma.review.findFirst({
      where: {
        id,
        tenantId: targetTenantId,
        deletedAt: null,
      },
      include: {
        product: {
          select: {
            id: true,
            title: true,
            slug: true,
            images: {
              orderBy: [{ isCover: 'desc' }, { order: 'asc' }],
              take: 4,
              select: { url: true, isCover: true, order: true },
            },
            price: true,
            salePrice: true,
          },
        },
        customer: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
          },
        },
      },
    });

    if (!review) {
      throw new NotFoundException(`Review with id "${id}" not found`);
    }

    return ResponseHelper.success(
      review,
      'Review details retrieved successfully',
    );
  }

  async replyToReview(
    id: string,
    dto: ReplyReviewDto,
    tenantId?: string,
    adminUser?: AuthUser,
  ) {
    const targetTenantId = await this.resolveTenantId(tenantId);

    const existing = await this.prisma.review.findFirst({
      where: {
        id,
        tenantId: targetTenantId,
        deletedAt: null,
      },
    });

    if (!existing) {
      throw new NotFoundException(`Review with id "${id}" not found`);
    }

    const updated = await this.prisma.review.update({
      where: { id: existing.id },
      data: {
        reply: dto.reply.trim(),
        updatedAt: new Date(),
      },
      include: {
        product: {
          select: {
            id: true,
            title: true,
            slug: true,
            images: {
              orderBy: [{ isCover: 'desc' }, { order: 'asc' }],
              take: 4,
              select: { url: true, isCover: true, order: true },
            },
          },
        },
      },
    });

    const adminName = adminUser?.name || adminUser?.email || 'Admin';
    this.logger.log(
      `Admin [${adminName}] replied to review "${id}" for product "${updated.product?.title}"`,
    );

    return ResponseHelper.success(updated, 'Admin reply posted successfully');
  }

  async createReviewManually(
    dto: CreateOwnerReviewDto,
    tenantId?: string,
    adminUser?: AuthUser,
  ) {
    const targetTenantId = await this.resolveTenantId(tenantId);

    if (!dto.productId?.trim()) {
      throw new BadRequestException(
        'Product ID is required to create a review',
      );
    }

    const productExists = await this.prisma.product.findFirst({
      where: {
        id: dto.productId.trim(),
        tenantId: targetTenantId,
        deletedAt: null,
      },
    });

    if (!productExists) {
      throw new NotFoundException(
        `Product with ID "${dto.productId}" not found`,
      );
    }

    const review = await this.prisma.review.create({
      data: {
        tenantId: targetTenantId,
        productId: productExists.id,
        author: dto.author.trim(),
        rating: dto.rating,
        title: dto.title?.trim() || '',
        body: dto.body.trim(),
        verified: dto.verified === true,
        size: dto.size?.trim() || null,
        status: dto.status || ReviewStatus.PUBLISHED,
      },
      include: {
        product: {
          select: {
            id: true,
            title: true,
            slug: true,
            images: {
              orderBy: [{ isCover: 'desc' }, { order: 'asc' }],
              take: 4,
              select: { url: true, isCover: true, order: true },
            },
          },
        },
      },
    });

    await syncProductReviewAggregates(this.prisma, productExists.id);

    const adminName = adminUser?.name || adminUser?.email || 'Admin';
    this.logger.log(
      `Admin [${adminName}] created review "${review.id}" for product "${review.product?.title}"`,
    );
    return ResponseHelper.success(review, 'Review created successfully');
  }

  async updateReviewStatus(
    id: string,
    dto: UpdateReviewStatusDto,
    tenantId?: string,
  ) {
    const targetTenantId = await this.resolveTenantId(tenantId);

    const existing = await this.prisma.review.findFirst({
      where: { id, tenantId: targetTenantId, deletedAt: null },
    });

    if (!existing) {
      throw new NotFoundException(`Review with id "${id}" not found`);
    }

    const normalizedStatus = (
      dto.status ? (dto.status as string).toUpperCase() : 'PUBLISHED'
    ) as ReviewStatus;

    const updated = await this.prisma.review.update({
      where: { id: existing.id },
      data: {
        status: normalizedStatus,
        updatedAt: new Date(),
      },
      include: {
        product: {
          select: {
            id: true,
            title: true,
            slug: true,
            images: {
              orderBy: [{ isCover: 'desc' }, { order: 'asc' }],
              take: 4,
              select: { url: true, isCover: true, order: true },
            },
          },
        },
      },
    });

    await syncProductReviewAggregates(this.prisma, existing.productId);

    return ResponseHelper.success(
      updated,
      `Review status updated to ${dto.status}`,
    );
  }

  async updateReview(id: string, dto: UpdateOwnerReviewDto, tenantId?: string) {
    const targetTenantId = await this.resolveTenantId(tenantId);

    const existing = await this.prisma.review.findFirst({
      where: { id, tenantId: targetTenantId, deletedAt: null },
    });

    if (!existing) {
      throw new NotFoundException(`Review with id "${id}" not found`);
    }

    const data: Prisma.ReviewUpdateInput = {
      updatedAt: new Date(),
    };

    if (dto.author !== undefined) data.author = dto.author.trim();
    if (dto.rating !== undefined) data.rating = dto.rating;
    if (dto.title !== undefined) data.title = dto.title.trim();
    if (dto.body !== undefined) data.body = dto.body.trim();
    if (dto.verified !== undefined) data.verified = dto.verified;
    if (dto.size !== undefined) data.size = dto.size.trim();
    if (dto.status !== undefined) data.status = dto.status;

    let nextProductId = existing.productId;
    if (dto.productId) {
      const productExists = await this.prisma.product.findFirst({
        where: {
          id: dto.productId,
          tenantId: targetTenantId,
          deletedAt: null,
        },
      });
      if (!productExists) {
        throw new NotFoundException(
          `Product with ID "${dto.productId}" not found`,
        );
      }
      data.product = { connect: { id: dto.productId } };
      nextProductId = dto.productId;
    }

    const updated = await this.prisma.review.update({
      where: { id: existing.id },
      data,
      include: {
        product: {
          select: {
            id: true,
            title: true,
            slug: true,
            images: {
              orderBy: [{ isCover: 'desc' }, { order: 'asc' }],
              take: 4,
              select: { url: true, isCover: true, order: true },
            },
          },
        },
      },
    });

    await syncProductReviewAggregates(this.prisma, nextProductId);
    if (existing.productId !== nextProductId) {
      await syncProductReviewAggregates(this.prisma, existing.productId);
    }

    return ResponseHelper.success(updated, 'Review updated successfully');
  }

  async deleteReview(id: string, tenantId?: string) {
    const targetTenantId = await this.resolveTenantId(tenantId);

    const existing = await this.prisma.review.findFirst({
      where: { id, tenantId: targetTenantId, deletedAt: null },
    });

    if (!existing) {
      throw new NotFoundException(`Review with id "${id}" not found`);
    }

    await this.prisma.review.update({
      where: { id: existing.id },
      data: {
        deletedAt: new Date(),
      },
    });

    await syncProductReviewAggregates(this.prisma, existing.productId);

    return ResponseHelper.success({ id }, 'Review deleted successfully');
  }
}
