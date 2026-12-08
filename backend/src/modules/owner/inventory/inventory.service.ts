import {
  StockEffects,
  StockService,
} from '../../../shared/stock/stock.service';
import { Prisma } from '../../../../prisma/generated/client';
import { Injectable, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  QueryInventoryDto,
  InventoryStockFilter,
  QueryStockMovementsDto,
} from './dto/query-inventory.dto';
import { AdjustStockDto, StockAdjustmentType } from './dto/adjust-stock.dto';
import { ResponseHelper } from '../../../common/helpers/response.helper';
import {
  ConflictException,
  NotFoundException,
} from '../../../common/exceptions/business.exception';

const DEFAULT_LOW_STOCK_THRESHOLD = 5;

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
  ) {}

  // Fetch inventory stock overview and dashboard metrics
  async getOverview(query?: QueryInventoryDto, tenantId?: string) {
    if (!tenantId) {
      throw new ConflictException(
        'Tenant could not be resolved from authenticated user token.',
      );
    }

    // 1. Tenant validation
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
    });
    if (!tenant) {
      throw new NotFoundException('Tenant');
    }

    // 2. Build where filter conditions
    const product: Prisma.ProductWhereInput = {
      tenantId,
      deletedAt: null,
    };
    const where: Prisma.ProductVariantWhereInput = {
      deletedAt: null,
      product,
    };

    // ক্যাটাগরি ফিল্টার
    if (query?.category && query.category !== 'all') {
      product.category = {
        OR: [{ id: query.category }, { slug: query.category }],
      };
    }

    // ব্র‍্যান্ড ফিল্টার
    if (query?.brand && query.brand !== 'all') {
      product.brand = {
        OR: [{ id: query.brand }, { slug: query.brand }],
      };
    }

    // সার্চ ফিল্টার (প্রোডাক্ট টাইটেল, SKU, কালার বা সাইজ)
    if (query?.search && query.search.trim()) {
      const q = query.search.trim();
      where.OR = [
        { sku: { contains: q, mode: 'insensitive' } },
        { color: { contains: q, mode: 'insensitive' } },
        { size: { contains: q, mode: 'insensitive' } },
        { product: { title: { contains: q, mode: 'insensitive' } } },
      ];
    }

    // স্টক স্ট্যাটাস ফিল্টার (All, Low, Out)
    // Low = on hand above zero and at or below the variant's own threshold
    // (default 5), matching the lowStockCount stat card.
    if (query?.stockStatus === InventoryStockFilter.OUT) {
      // Includes variants below zero (units owed to pre-orders)
      where.stock = { lte: 0 };
    } else if (query?.stockStatus === InventoryStockFilter.LOW) {
      where.AND = [
        {
          OR: [
            {
              lowStockThreshold: null,
              stock: { gt: 0, lte: DEFAULT_LOW_STOCK_THRESHOLD },
            },
            {
              stock: {
                gt: 0,
                lte: this.prisma.productVariant.fields.lowStockThreshold,
              },
            },
          ],
        },
      ];
    }

    // ৩. পেজিনেশন ও সর্টিং
    const page = query?.page && query.page > 0 ? Number(query.page) : 1;
    const limit =
      query?.limit && query.limit > 0 ? Math.min(Number(query.limit), 100) : 50;
    const skip = (page - 1) * limit;

    // সর্টিং ডিরেকশন
    const sortOrder = query?.sortOrder === 'asc' ? 'asc' : 'desc';
    let primaryOrder: Prisma.ProductVariantOrderByWithRelationInput = {
      createdAt: sortOrder,
    };

    if (query?.sortBy === 'stock') {
      primaryOrder = { stock: sortOrder };
    } else if (query?.sortBy === 'sku') {
      primaryOrder = { sku: sortOrder };
    } else if (query?.sortBy === 'title') {
      primaryOrder = { product: { title: sortOrder } };
    } else if (query?.sortBy === 'updatedAt') {
      primaryOrder = { updatedAt: sortOrder };
    }
    // id tiebreaker keeps paging deterministic
    const orderBy: Prisma.ProductVariantOrderByWithRelationInput[] = [
      primaryOrder,
      { id: 'asc' },
    ];

    // ৪. ডাটাবেজ থেকে ভ্যারিয়েন্ট তালিকা এবং ফুল মেট্রিক্স ফেচ
    const [stats, filteredVariants, totalFiltered] = await Promise.all([
      // পুরো স্টোরের সামারি মেট্রিক্স (single aggregate query, no row load)
      this.getStoreStockStats(tenantId),

      // ফিল্টার করা আইটেম তালিকা (ইনভেন্টরি টেবিলের জন্য)
      this.prisma.productVariant.findMany({
        where,
        include: {
          product: {
            select: {
              id: true,
              title: true,
              slug: true,
              price: true,
              salePrice: true,
              cost: true,
              category: {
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
                },
              },
              images: {
                where: { isCover: true },
                take: 1,
                select: {
                  url: true,
                  alt: true,
                },
              },
            },
          },
        },
        orderBy,
        skip,
        take: limit,
      }),

      // মোট ফিল্টার্ড সংখ্যা
      this.prisma.productVariant.count({ where }),
    ]);

    // ৫. রেসপন্স রিটার্ন
    const meta = ResponseHelper.buildPaginationMeta(totalFiltered, page, limit);
    return {
      ...ResponseHelper.success(
        {
          stats,
          pagination: meta,
          items: filteredVariants,
        },
        'Inventory overview retrieved successfully',
      ),
      meta,
    };
  }

  /**
   * Store-wide stock metrics computed in the database (one aggregate query)
   * instead of loading every variant row.
   */
  private async getStoreStockStats(tenantId: string) {
    const rows = await this.prisma.$queryRaw<
      Array<{
        totalVariants: bigint | number | null;
        totalStock: bigint | number | string | null;
        totalStockValue: Prisma.Decimal | number | string | null;
        lowStockCount: bigint | number | null;
        outOfStockCount: bigint | number | null;
        preorderedUnits: bigint | number | null;
      }>
    >`
      SELECT
        COUNT(*) AS "totalVariants",
        COALESCE(SUM(GREATEST(v."stock", 0)), 0) AS "totalStock",
        COALESCE(SUM(GREATEST(v."stock", 0) * COALESCE(p."cost", 0)), 0) AS "totalStockValue",
        COUNT(*) FILTER (
          WHERE v."stock" > 0
            AND v."stock" <= COALESCE(v."lowStockThreshold", ${DEFAULT_LOW_STOCK_THRESHOLD})
        ) AS "lowStockCount",
        COUNT(*) FILTER (WHERE v."stock" <= 0) AS "outOfStockCount",
        COALESCE(SUM(GREATEST(-v."stock", 0)), 0) AS "preorderedUnits"
      FROM product_variants v
      INNER JOIN products p ON p."id" = v."productId"
      WHERE v."deletedAt" IS NULL
        AND p."tenantId" = ${tenantId}
        AND p."deletedAt" IS NULL
    `;
    const r = rows[0];
    return {
      totalVariants: Number(r?.totalVariants ?? 0),
      totalStock: Number(r?.totalStock ?? 0),
      totalStockValue: Number(r?.totalStockValue ?? 0),
      lowStockCount: Number(r?.lowStockCount ?? 0),
      outOfStockCount: Number(r?.outOfStockCount ?? 0),
      // Units sold as pre-orders that are still waiting for stock
      preorderedUnits: Number(r?.preorderedUnits ?? 0),
    };
  }

  /** Stock movement ledger for the tenant (DB only — no seed), paginated. */
  async getMovements(
    tenantId?: string,
    query: QueryStockMovementsDto | number = {},
  ) {
    if (!tenantId) {
      throw new ConflictException(
        'Tenant could not be resolved from authenticated user token.',
      );
    }

    const q: QueryStockMovementsDto =
      typeof query === 'number' ? { limit: query } : query;
    const page = q.page && q.page > 0 ? Number(q.page) : 1;
    const limit = Math.min(Math.max(Number(q.limit) || 100, 1), 200);
    const skip = (page - 1) * limit;

    const where: Prisma.StockMovementWhereInput = { tenantId };
    const s = q.search?.trim();
    if (s) {
      where.OR = [
        { ref: { contains: s, mode: 'insensitive' } },
        { note: { contains: s, mode: 'insensitive' } },
        { by: { contains: s, mode: 'insensitive' } },
        { variant: { sku: { contains: s, mode: 'insensitive' } } },
        {
          variant: { product: { title: { contains: s, mode: 'insensitive' } } },
        },
      ];
    }

    const [rows, total] = await Promise.all([
      this.prisma.stockMovement.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
        include: {
          variant: {
            select: {
              id: true,
              sku: true,
              color: true,
              size: true,
              product: {
                select: { id: true, title: true },
              },
            },
          },
        },
      }),
      this.prisma.stockMovement.count({ where }),
    ]);

    const items = rows.map((m) => {
      const variantLabel = [m.variant?.color, m.variant?.size]
        .filter(Boolean)
        .join(' / ');
      const productTitle =
        m.variant?.product?.title || 'Product title unavailable';
      return {
        id: m.id,
        at: m.createdAt,
        sku: m.variant?.sku || m.variantId,
        product: variantLabel
          ? `${productTitle} · ${variantLabel}`
          : productTitle,
        change: m.change,
        stockBefore: m.stockBefore,
        stockAfter: m.stockAfter,
        reason: String(m.reason || '').replace(/_/g, ' '),
        by: m.by || '—',
        ref: m.ref,
        note: m.note,
        variantId: m.variantId,
      };
    });

    const meta = ResponseHelper.buildPaginationMeta(total, page, limit);
    return {
      ...ResponseHelper.success(
        { items, total, pagination: meta },
        'Stock movements retrieved successfully',
      ),
      meta,
    };
  }

  /**
   * ধাপ ২: স্টক এডজাস্টমেন্ট (Stock Adjustment with Audit Log & Atomic Transaction)
   */
  async adjustStock(dto: AdjustStockDto, tenantId?: string, actor?: string) {
    // The store always comes from the signed-in owner's token. dto.tenantId is
    // still accepted (old clients send it) but never trusted: an owner must not
    // be able to change another store's stock.
    if (!tenantId) {
      throw new ConflictException(
        'Tenant could not be resolved from authenticated user token.',
      );
    }
    const targetTenantId = tenantId;

    // ১. ভ্যারিয়েন্ট ও টেন্যান্ট ওনারশিপ চেক
    const variant = await this.prisma.productVariant.findFirst({
      where: {
        id: dto.variantId,
        deletedAt: null,
        product: {
          tenantId: targetTenantId,
          deletedAt: null,
        },
      },
      include: {
        product: {
          select: {
            id: true,
            title: true,
          },
        },
      },
    });

    if (!variant) {
      throw new NotFoundException('Product variant');
    }

    if (
      ![
        StockAdjustmentType.ADD,
        StockAdjustmentType.SUBTRACT,
        StockAdjustmentType.SET,
      ].includes(dto.type)
    ) {
      throw new BadRequestException('Invalid adjustment type');
    }

    // ২. Row-locked change through the central stock service: written to the
    // ledger, and new stock fills waiting pre-orders first (oldest first).
    const stockEffects = new StockEffects();
    const result = await this.prisma.$transaction(async (tx) => {
      let delta: number | undefined;
      let setTo: number | undefined;
      if (dto.type === StockAdjustmentType.ADD) {
        delta = dto.quantity;
      } else if (dto.type === StockAdjustmentType.SUBTRACT) {
        delta = -dto.quantity;
      } else {
        // "Set" is the physical count on the shelf. Units owed to waiting
        // pre-orders are already sold, so sellable stock = count - owed.
        const owed = await this.stock.openBackorders(tx, variant.id);
        setTo = dto.quantity - owed;
      }

      const { after } = await this.stock.change(
        tx,
        {
          tenantId: targetTenantId,
          variantId: variant.id,
          delta,
          setTo,
          reason: dto.reason,
          ref: dto.ref || null,
          note: dto.note || null,
          by: actor || 'Store Owner',
          requireAvailable: dto.type === StockAdjustmentType.SUBTRACT,
          unavailableMessage: `Cannot reduce ${dto.quantity} items. Only ${Math.max(0, variant.stock)} on hand.`,
        },
        stockEffects,
      );

      const updatedVariant = await tx.productVariant.findUniqueOrThrow({
        where: { id: variant.id },
      });
      const movement = await tx.stockMovement.findFirst({
        where: { variantId: variant.id },
        orderBy: { createdAt: 'desc' },
      });
      return { variant: updatedVariant, movement, stockAfter: after };
    });
    this.stock.flushLater(stockEffects);
    const stockAfter = result.stockAfter;

    return ResponseHelper.success(
      result,
      `Stock adjusted successfully. New stock: ${stockAfter}`,
    );
  }
}
