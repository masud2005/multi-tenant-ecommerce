import { Injectable } from '@nestjs/common';
import { StockService } from '../../../shared/stock/stock.service';
import { Prisma } from '../../../../prisma/generated/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { MANUAL_ORDER_BY } from '../../../common/helpers/reorder.helper';
import { PRODUCT_SORT_FIELDS, QueryProductDto } from './dto/query-product.dto';

/** Store search synonyms (kept in sync with the storefront's former client list). */
const SEARCH_SYNONYMS: Record<string, string> = {
  punjabi: 'panjabi',
  panjabee: 'panjabi',
  sharee: 'saree',
  sari: 'saree',
  shoes: 'sneakers',
  kurti: 'kurta',
  bag: 'tote',
  earrings: 'jhumka',
};

/** Matches the admin "low stock" badge: 1..(LOW_STOCK_THRESHOLD * 2) available. */
const LOW_STOCK_MAX = 10;

/** Display order of known sizes in facets; unknown sizes follow alphabetically. */
const SIZE_ORDER = [
  'XS',
  'S',
  'M',
  'L',
  'XL',
  'XXL',
  '2XL',
  '3XL',
  'XXXL',
  'FREE SIZE',
];

type Where = Prisma.ProductWhereInput;

/**
 * Filter groups are kept apart so facet counts can leave one group out
 * (e.g. brand counts ignore the brand filter itself).
 */
export interface ListingWhere {
  /** Always applied: tenant, status, search, collection / brand / category scope, ids. */
  scope: Where[];
  category?: Where;
  brand?: Where;
  size?: Where;
  color?: Where;
  price?: Where;
  inStock?: Where;
  onSale?: Where;
  rating?: Where;
  stock?: Where;
}

export type FilterGroup = Exclude<keyof ListingWhere, 'scope'>;

const ALL_GROUPS: FilterGroup[] = [
  'category',
  'brand',
  'size',
  'color',
  'price',
  'inStock',
  'onSale',
  'rating',
  'stock',
];

const NONE: Where = { id: { in: [] } };
const ci = (value: string) => ({ equals: value, mode: 'insensitive' as const });

/** Lower-cased search words (max 8) with their synonyms. */
export function searchTerms(search?: string): string[][] {
  if (!search) return [];
  return search
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean)
    .slice(0, 8)
    .map((w) => {
      const syn = SEARCH_SYNONYMS[w];
      return syn && syn !== w ? [w, syn] : [w];
    });
}

function wordMatches(word: string): Where[] {
  return [
    { searchText: { contains: word } },
    { brand: { name: { contains: word, mode: 'insensitive' } } },
    {
      category: {
        OR: [
          { name: { contains: word, mode: 'insensitive' } },
          { slug: { contains: word, mode: 'insensitive' } },
        ],
      },
    },
    { subcategory: { name: { contains: word, mode: 'insensitive' } } },
    {
      variants: {
        some: {
          deletedAt: null,
          OR: [
            { color: { contains: word, mode: 'insensitive' } },
            { sku: { contains: word, mode: 'insensitive' } },
          ],
        },
      },
    },
  ];
}

/** Every word must match somewhere (a word matches if it or its synonym does). */
export function searchWhere(search?: string): Where | undefined {
  const terms = searchTerms(search);
  if (terms.length === 0) return undefined;
  return {
    AND: terms.map((alternatives) => ({
      OR: alternatives.flatMap(wordMatches),
    })),
  };
}

function categoryRefWhere(values: string[]): Prisma.CategoryWhereInput {
  return {
    OR: [
      { id: { in: values } },
      { slug: { in: values } },
      ...values.map((v) => ({ name: ci(v) })),
    ],
  };
}

function brandRefWhere(values: string[]): Prisma.BrandWhereInput {
  return {
    OR: [
      { id: { in: values } },
      { slug: { in: values } },
      ...values.map((v) => ({ name: ci(v) })),
    ],
  };
}

/**
 * Products that belong to a collection. Manual collections use their product
 * links; automated (RULE) collections are evaluated on the server:
 *   Tag   contains/equals → any tag
 *   Price is less than   → effective price
 *   other contains/equals → title
 */
export function collectionProductsWhere(collection: {
  id: string;
  type: string;
  rule: unknown;
}): Where {
  if (collection.type !== 'RULE') {
    return { collections: { some: { collectionId: collection.id } } };
  }

  const rule = (collection.rule ?? {}) as Record<string, unknown>;
  const text = (v: unknown, fallback = '') =>
    typeof v === 'string' || typeof v === 'number' ? String(v) : fallback;
  const field = text(rule.field);
  const op = text(rule.op ?? rule.condition, 'contains').toLowerCase();
  const raw = text(rule.value).trim();
  const value = raw.toLowerCase();

  if (field === 'Price') {
    const num = Number(raw);
    return Number.isFinite(num) && raw !== ''
      ? { effectivePrice: { lt: num } }
      : NONE;
  }

  if (value === '') return {}; // empty rule value matches every product

  if (field === 'Tag') {
    const sep = String.fromCharCode(31);
    return op === 'equals'
      ? { tagsText: { contains: `${sep}${value}${sep}` } }
      : { tagsText: { contains: value } };
  }

  return op === 'equals'
    ? { title: ci(raw) }
    : { title: { contains: raw, mode: 'insensitive' } };
}

export function combine(w: ListingWhere, exclude: FilterGroup[] = []): Where {
  const parts: Where[] = [...w.scope];
  for (const group of ALL_GROUPS) {
    const part = w[group];
    if (part && !exclude.includes(group)) parts.push(part);
  }
  return { AND: parts };
}

@Injectable()
export class ProductListingQuery {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
  ) {}

  /** "Can be bought now": stock on hand, or pre-order when the store allows it. */
  private async buyableWhere(tenantId: string): Promise<Where> {
    return (await this.stock.preordersEnabled(tenantId))
      ? { OR: [{ availableStock: { gt: 0 } }, { preorder: true }] }
      : { availableStock: { gt: 0 } };
  }

  /** Translate a list query into grouped Prisma conditions. */
  async build(
    tenantId: string,
    q: QueryProductDto,
    storefront: boolean,
    searchOverride?: string,
  ): Promise<ListingWhere> {
    const scope: Where[] = [{ tenantId, deletedAt: null }];

    if (storefront) scope.push({ status: 'PUBLISHED' });
    else if (q.status) scope.push({ status: q.status });

    const search = searchWhere(searchOverride ?? q.search);
    if (search) scope.push(search);

    if (q.ids?.length) {
      scope.push({ OR: [{ id: { in: q.ids } }, { slug: { in: q.ids } }] });
    }

    if (q.category && q.category !== 'all') {
      scope.push({
        category: { OR: [{ id: q.category }, { slug: q.category }] },
      });
    }

    if (q.subcategory && q.subcategory !== 'all') {
      scope.push({
        subcategory: {
          OR: [
            { id: q.subcategory },
            { slug: q.subcategory },
            { name: ci(q.subcategory) },
          ],
        },
      });
    }

    if (q.brand && q.brand !== 'all') {
      scope.push({ brand: brandRefWhere([q.brand]) });
    }

    if (q.collection && q.collection !== 'all') {
      scope.push(
        await this.collectionWhere(tenantId, q.collection, storefront),
      );
    }

    // Owner only: preview an automated collection rule before it is saved
    if (!storefront && q.ruleField) {
      scope.push(
        collectionProductsWhere({
          id: '',
          type: 'RULE',
          rule: {
            field: q.ruleField,
            op: q.ruleOp ?? 'contains',
            value: q.ruleValue ?? '',
          },
        }),
      );
    }

    if (q.isBestseller !== undefined)
      scope.push({ isBestseller: q.isBestseller });
    if (q.isNew !== undefined) scope.push({ isNew: q.isNew });

    const w: ListingWhere = { scope };

    if (q.categories?.length) {
      const ref = categoryRefWhere(q.categories);
      w.category = { OR: [{ category: ref }, { subcategory: ref }] };
    }

    if (q.brands?.length) {
      w.brand = { brand: brandRefWhere(q.brands) };
    }

    if (q.sizes?.length) {
      w.size = {
        variants: {
          some: { deletedAt: null, OR: q.sizes.map((s) => ({ size: ci(s) })) },
        },
      };
    }

    if (q.colors?.length) {
      w.color = {
        variants: {
          some: {
            deletedAt: null,
            OR: q.colors.map((c) => ({ color: ci(c) })),
          },
        },
      };
    }

    if (q.minPrice !== undefined || q.maxPrice !== undefined) {
      w.price = {
        effectivePrice: {
          ...(q.minPrice !== undefined ? { gte: q.minPrice } : {}),
          ...(q.maxPrice !== undefined ? { lte: q.maxPrice } : {}),
        },
      };
    }

    if (q.inStock === true) {
      w.inStock = await this.buyableWhere(tenantId);
    }

    if (q.onSale === true) w.onSale = { isOnSale: true };

    if (q.minRating !== undefined && q.minRating > 0) {
      w.rating = { rating: { gte: q.minRating } };
    }

    if (q.stock === 'out') {
      w.stock = { NOT: await this.buyableWhere(tenantId) };
    } else if (q.stock === 'low') {
      w.stock = { availableStock: { gt: 0, lte: LOW_STOCK_MAX } };
    }

    return w;
  }

  /**
   * Manual collections use their product links. Automated collections are
   * evaluated here with the same rules the storefront used to apply:
   *   Tag   contains/equals → any tag
   *   Price is less than   → effective price
   *   other contains/equals → title
   */
  private async collectionWhere(
    tenantId: string,
    ref: string,
    storefront: boolean,
  ): Promise<Where> {
    const collection = await this.prisma.collection.findFirst({
      where: {
        tenantId,
        deletedAt: null,
        OR: [{ id: ref }, { slug: ref }],
        ...(storefront ? { isActive: true } : {}),
      },
      select: { id: true, type: true, rule: true },
    });
    if (!collection) return NONE;
    return collectionProductsWhere(collection);
  }

  /** Order for list queries. `sort` (storefront) wins over sortBy/sortOrder. */
  orderBy(q: QueryProductDto): Prisma.ProductOrderByWithRelationInput[] {
    const tail: Prisma.ProductOrderByWithRelationInput[] = [
      { order: 'asc' },
      { id: 'asc' },
    ];

    switch (q.sort) {
      case 'featured':
      case 'relevance':
        return MANUAL_ORDER_BY;
      case 'newest':
        return [{ createdAt: 'desc' }, ...tail];
      case 'price_asc':
        return [{ effectivePrice: 'asc' }, ...tail];
      case 'price_desc':
        return [{ effectivePrice: 'desc' }, ...tail];
      case 'popular':
        return [{ sold: 'desc' }, ...tail];
      case 'rating':
        return [{ rating: 'desc' }, { reviewCount: 'desc' }, ...tail];
    }

    const sortBy = (PRODUCT_SORT_FIELDS as readonly string[]).includes(
      q.sortBy ?? '',
    )
      ? (q.sortBy as (typeof PRODUCT_SORT_FIELDS)[number])
      : 'order';
    const dir: 'asc' | 'desc' =
      q.sortOrder === 'asc' || q.sortOrder === 'desc'
        ? q.sortOrder
        : sortBy === 'order'
          ? 'asc'
          : 'desc';

    if (sortBy === 'order' && dir === 'asc') return MANUAL_ORDER_BY;
    return [{ [sortBy]: dir }, ...tail];
  }

  /** Facet counts for the storefront filter panel. */
  async facets(
    tenantId: string,
    q: QueryProductDto,
    storefront: boolean,
    searchOverride?: string,
  ) {
    const w = await this.build(tenantId, q, storefront, searchOverride);

    const scopeOnly = combine(w, ALL_GROUPS);
    const scopeAndCategory = combine({ scope: w.scope, category: w.category });
    const scopeCategoryBrand = combine({
      scope: w.scope,
      category: w.category,
      brand: w.brand,
    });

    const [
      byCategory,
      bySubcategory,
      byBrand,
      sizeRows,
      colorRows,
      inStockCount,
      onSaleCount,
      priceRange,
      total,
    ] = await Promise.all([
      this.prisma.product.groupBy({
        by: ['categoryId'],
        where: scopeOnly,
        _count: { _all: true },
      }),
      this.prisma.product.groupBy({
        by: ['subcategoryId'],
        where: { AND: [scopeOnly, { subcategoryId: { not: null } }] },
        _count: { _all: true },
      }),
      this.prisma.product.groupBy({
        by: ['brandId'],
        where: { AND: [scopeAndCategory, { brandId: { not: null } }] },
        _count: { _all: true },
      }),
      this.prisma.productVariant.groupBy({
        by: ['size', 'productId'],
        where: { deletedAt: null, product: scopeCategoryBrand },
      }),
      this.prisma.productVariant.groupBy({
        by: ['color', 'productId'],
        where: { deletedAt: null, product: scopeCategoryBrand },
        _max: { colorHex: true },
      }),
      this.prisma.product.count({
        where: {
          AND: [scopeCategoryBrand, await this.buyableWhere(tenantId)],
        },
      }),
      this.prisma.product.count({
        where: { AND: [scopeCategoryBrand, { isOnSale: true }] },
      }),
      this.prisma.product.aggregate({
        where: scopeOnly,
        _min: { effectivePrice: true },
        _max: { effectivePrice: true },
      }),
      this.prisma.product.count({ where: combine(w) }),
    ]);

    // Categories (main + sub counts)
    const categoryCounts = new Map<string, number>();
    byCategory.forEach((r) => categoryCounts.set(r.categoryId, r._count._all));
    bySubcategory.forEach((r) => {
      if (r.subcategoryId) {
        categoryCounts.set(
          r.subcategoryId,
          (categoryCounts.get(r.subcategoryId) ?? 0) + r._count._all,
        );
      }
    });
    const categoryRows = categoryCounts.size
      ? await this.prisma.category.findMany({
          where: { id: { in: [...categoryCounts.keys()] } },
          select: { id: true, slug: true, name: true, parentId: true },
          orderBy: MANUAL_ORDER_BY,
        })
      : [];

    // Brands in manual brand order
    const brandCounts = new Map(
      byBrand.map((r) => [r.brandId as string, r._count._all]),
    );
    const brandRows = brandCounts.size
      ? await this.prisma.brand.findMany({
          where: { id: { in: [...brandCounts.keys()] } },
          select: { id: true, slug: true, name: true, order: true },
          orderBy: MANUAL_ORDER_BY,
        })
      : [];

    // Sizes and colors: number of distinct products per value
    const sizeCounts = new Map<string, number>();
    sizeRows.forEach((r) => {
      const key = r.size.trim();
      if (key) sizeCounts.set(key, (sizeCounts.get(key) ?? 0) + 1);
    });
    const rank = (s: string) => {
      const i = SIZE_ORDER.indexOf(s.toUpperCase());
      return i === -1 ? SIZE_ORDER.length : i;
    };
    const sizes = [...sizeCounts.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort(
        (a, b) =>
          rank(a.value) - rank(b.value) || a.value.localeCompare(b.value),
      );

    const colorCounts = new Map<
      string,
      { count: number; hex: string | null }
    >();
    colorRows.forEach((r) => {
      const key = r.color.trim();
      if (!key) return;
      const prev = colorCounts.get(key);
      colorCounts.set(key, {
        count: (prev?.count ?? 0) + 1,
        hex: prev?.hex ?? r._max.colorHex ?? null,
      });
    });
    const colors = [...colorCounts.entries()]
      .map(([name, v]) => ({ name, hex: v.hex, count: v.count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

    return {
      total,
      categories: categoryRows.map((c) => ({
        id: c.id,
        slug: c.slug,
        name: c.name,
        parentId: c.parentId,
        count: categoryCounts.get(c.id) ?? 0,
      })),
      brands: brandRows.map((b) => ({
        id: b.id,
        slug: b.slug,
        name: b.name,
        order: b.order,
        count: brandCounts.get(b.id) ?? 0,
      })),
      sizes,
      colors,
      inStockCount,
      onSaleCount,
      price: {
        min: priceRange._min.effectivePrice
          ? Number(priceRange._min.effectivePrice)
          : 0,
        max: priceRange._max.effectivePrice
          ? Number(priceRange._max.effectivePrice)
          : 0,
      },
    };
  }
}
