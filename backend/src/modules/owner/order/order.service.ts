import {
  CLOSED_ORDER_STATUSES,
  RestockableOrder,
  StockEffects,
  StockService,
} from '../../../shared/stock/stock.service';
import type { AuthUser } from '../../../common/decorators/current-user.decorator';
import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { NotificationService } from '../../notification/notification.service';
import { ResponseHelper } from '../../../common/helpers/response.helper';
import {
  OrderQueryDto,
  PaymentQueryDto,
  UpdateOrderStatusDto,
  AddOrderNoteDto,
  RefundOrderDto,
} from './dto';
import {
  OrderStatus,
  PaymentStatus,
  FulfillmentStatus,
  PaymentMethod,
  StockMovementReason,
  Prisma,
} from '../../../../prisma/generated/client';

@Injectable()
export class OrderService {
  private readonly logger = new Logger(OrderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationService: NotificationService,
    private readonly stock: StockService,
  ) {}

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

  /** Restore variant stock + ledger rows for cancelled / failed / refunded orders. */
  /**
   * Put an order's units back into stock for cancelled / failed / refunded
   * orders. Each unit is restored at most once, whatever the path.
   */
  private async restoreOrderStock(
    tx: Prisma.TransactionClient,
    order: RestockableOrder,
    reason: StockMovementReason,
    by: string,
    note: string,
    effects: StockEffects,
  ) {
    return this.stock.restockOrder(tx, order, { reason, by, note }, effects);
  }

  private async resolveListTenantId(tenantId?: string): Promise<string> {
    let targetTenantId = tenantId;
    if (!targetTenantId) {
      const defaultTenant = await this.prisma.tenant.findFirst({
        where: { deletedAt: null },
        orderBy: { createdAt: 'asc' },
      });
      targetTenantId = defaultTenant?.id;
    }

    if (!targetTenantId) {
      throw new NotFoundException('Store tenant context not found');
    }
    return targetTenantId;
  }

  /** Inclusive created-at range; an end date without a time covers the whole day. */
  private buildDateRange(
    startDate?: string,
    endDate?: string,
  ): { gte?: Date; lte?: Date } | undefined {
    if (!startDate && !endDate) return undefined;
    const range: { gte?: Date; lte?: Date } = {};
    if (startDate) {
      const start = new Date(startDate);
      if (Number.isNaN(start.getTime())) {
        throw new BadRequestException('startDate is not a valid date');
      }
      range.gte = start;
    }
    if (endDate) {
      const end = new Date(endDate);
      if (Number.isNaN(end.getTime())) {
        throw new BadRequestException('endDate is not a valid date');
      }
      end.setHours(23, 59, 59, 999);
      range.lte = end;
    }
    return range;
  }

  /** Where-clause for one order tab (or an exact order status). */
  private buildOrderTabWhere(
    query: OrderQueryDto,
  ): Prisma.OrderWhereInput | undefined {
    const activeTab = query.tab?.toLowerCase() || query.status?.toLowerCase();

    // Open orders with pre-order units still waiting for stock
    if (activeTab === 'preorder' || activeTab === 'awaiting_stock') {
      return {
        status: { notIn: CLOSED_ORDER_STATUSES },
        items: { some: { backorderedQty: { gt: 0 } } },
      };
    }

    if (activeTab === 'unfulfilled') {
      return {
        status: {
          notIn: [
            OrderStatus.DELIVERED,
            OrderStatus.CANCELLED,
            OrderStatus.FAILED,
          ],
        },
        OR: [
          {
            status: {
              in: [
                OrderStatus.CONFIRMED,
                OrderStatus.PROCESSING,
                OrderStatus.PENDING_PAYMENT,
              ],
            },
          },
          { fulfillmentStatus: FulfillmentStatus.UNFULFILLED },
        ],
      };
    }
    if (activeTab === 'unpaid') {
      return {
        status: { notIn: [OrderStatus.CANCELLED, OrderStatus.FAILED] },
        OR: [
          { status: OrderStatus.PENDING_PAYMENT },
          {
            paymentStatus: {
              in: [
                PaymentStatus.PENDING,
                PaymentStatus.FAILED,
                PaymentStatus.PARTIALLY_PAID,
              ],
            },
          },
        ],
      };
    }
    if (activeTab === 'packed') {
      return { status: OrderStatus.PACKED };
    }
    if (activeTab === 'shipped' || activeTab === 'in_transit') {
      return {
        status: { in: [OrderStatus.SHIPPED, OrderStatus.OUT_FOR_DELIVERY] },
      };
    }
    if (activeTab === 'returns') {
      return {
        status: {
          in: [
            OrderStatus.RETURN_REQUESTED,
            OrderStatus.RETURNED,
            OrderStatus.REFUNDED,
            OrderStatus.PARTIALLY_REFUNDED,
          ],
        },
      };
    }
    if (activeTab === 'closed') {
      return {
        status: {
          in: [
            OrderStatus.DELIVERED,
            OrderStatus.CANCELLED,
            OrderStatus.FAILED,
          ],
        },
      };
    }
    if (
      query.status &&
      Object.values(OrderStatus).includes(
        query.status.toUpperCase() as OrderStatus,
      )
    ) {
      return { status: query.status.toUpperCase() as OrderStatus };
    }
    return undefined;
  }

  // Fetch all orders for tenant with filtering, search, pagination, and status counters
  async getOrders(query: OrderQueryDto, tenantId?: string) {
    const targetTenantId = await this.resolveListTenantId(tenantId);

    // Search + filters (everything except the tab / status selection). The tab
    // counters are computed against this so they reflect the active search.
    const baseWhere: Prisma.OrderWhereInput = {
      tenantId: targetTenantId,
      deletedAt: null,
    };
    const baseAnd: Prisma.OrderWhereInput[] = [];

    // Keyword search across order number, customer name, email, and phone
    if (query.search?.trim()) {
      const s = query.search.trim();
      baseAnd.push({
        OR: [
          { number: { contains: s, mode: 'insensitive' } },
          { customerName: { contains: s, mode: 'insensitive' } },
          { email: { contains: s, mode: 'insensitive' } },
          { phone: { contains: s, mode: 'insensitive' } },
        ],
      });
    }
    if (query.paymentStatus) baseWhere.paymentStatus = query.paymentStatus;
    if (query.fulfillmentStatus) {
      baseWhere.fulfillmentStatus = query.fulfillmentStatus;
    }
    if (query.paymentMethod) baseWhere.paymentMethod = query.paymentMethod;
    if (query.channel) baseWhere.channel = query.channel;
    const createdAt = this.buildDateRange(query.startDate, query.endDate);
    if (createdAt) baseWhere.createdAt = createdAt;
    if (baseAnd.length) baseWhere.AND = baseAnd;

    const withTab = (
      tab: Prisma.OrderWhereInput | undefined,
    ): Prisma.OrderWhereInput => (tab ? { AND: [baseWhere, tab] } : baseWhere);

    const where = withTab(this.buildOrderTabWhere(query));

    const page = query.page && query.page > 0 ? query.page : 1;
    const limit = Math.min(
      query.limit && query.limit > 0 ? query.limit : 50,
      100,
    );
    const skip = (page - 1) * limit;

    const sortBy = query.sortBy || 'createdAt';
    const sortOrder = query.sortOrder || 'desc';
    const orderBy: Prisma.OrderOrderByWithRelationInput[] = [
      { [sortBy]: sortOrder },
      { id: sortOrder },
    ];

    const countTab = (tab: string) =>
      this.prisma.order.count({
        where: withTab(this.buildOrderTabWhere({ tab } as OrderQueryDto)),
      });

    // Run parallel queries for order list, total count, and tab status metrics
    const [
      orders,
      total,
      allCount,
      unfulfilledCount,
      unpaidCount,
      packedCount,
      shippedCount,
      returnsCount,
      closedCount,
      preorderCount,
    ] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: {
          items: true,
          shippingAddress: true,
          attempts: true,
          timeline: {
            orderBy: { createdAt: 'asc' },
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
      this.prisma.order.count({ where }),
      this.prisma.order.count({ where: baseWhere }),
      countTab('unfulfilled'),
      countTab('unpaid'),
      countTab('packed'),
      countTab('shipped'),
      countTab('returns'),
      countTab('closed'),
      countTab('preorder'),
    ]);

    const counts = {
      all: allCount,
      unfulfilled: unfulfilledCount,
      unpaid: unpaidCount,
      packed: packedCount,
      shipped: shippedCount,
      returns: returnsCount,
      closed: closedCount,
      preorder: preorderCount,
    };
    const pageMeta = ResponseHelper.buildPaginationMeta(total, page, limit);

    // `data` keeps its original object shape for existing clients; the standard
    // pagination meta (plus tab counts) is also exposed as `meta`.
    return {
      ...ResponseHelper.success(
        {
          orders,
          pagination: {
            total,
            page,
            limit,
            totalPages: pageMeta.totalPages,
          },
          counts,
        },
        'Orders retrieved successfully',
      ),
      meta: { ...pageMeta, counts },
    };
  }

  // Paginated payment ledger (MFS payments, COD collections, refunds) derived from orders
  async getPayments(query: PaymentQueryDto, tenantId?: string) {
    const targetTenantId = await this.resolveListTenantId(tenantId);

    const page = query.page && query.page > 0 ? query.page : 1;
    const limit = Math.min(
      query.limit && query.limit > 0 ? query.limit : 25,
      100,
    );
    const skip = (page - 1) * limit;
    const range = this.buildDateRange(query.startDate, query.endDate);
    const search = query.search?.trim();

    // Orders in scope: tenant + keyword search (order number, customer, phone, TrxID / sender)
    const orderFilters: Prisma.Sql[] = [
      Prisma.sql`o."tenantId" = ${targetTenantId}`,
      Prisma.sql`o."deletedAt" IS NULL`,
    ];
    if (search) {
      const pattern = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      orderFilters.push(Prisma.sql`(
        o.number ILIKE ${pattern}
        OR o."customerName" ILIKE ${pattern}
        OR o.email ILIKE ${pattern}
        OR o.phone ILIKE ${pattern}
        OR EXISTS (
          SELECT 1 FROM payment_attempts sp
          WHERE sp."orderId" = o.id AND sp."gatewayRef" ILIKE ${pattern}
        )
      )`);
    }

    // One row per MFS payment / COD collection, plus one per refunded order.
    const txns = Prisma.sql`
      WITH base AS (
        SELECT
          o.id, o.number, o."customerName", o.email,
          o."paymentMethod"::text AS "paymentMethod",
          o."paymentStatus"::text AS "paymentStatus",
          o.total, o.refunded, o."codCollected", o.courier,
          o."createdAt", o."updatedAt",
          a.id AS "attemptId", a.amount AS "attemptAmount",
          a.status::text AS "attemptStatus", a."gatewayRef",
          a."createdAt" AS "attemptAt"
        FROM orders o
        LEFT JOIN LATERAL (
          SELECT pa.id, pa.amount, pa.status, pa."gatewayRef", pa."createdAt"
          FROM payment_attempts pa
          WHERE pa."orderId" = o.id
          ORDER BY pa."createdAt" ASC, pa.id ASC
          LIMIT 1
        ) a ON true
        WHERE ${Prisma.join(orderFilters, ' AND ')}
      ),
      txns AS (
        SELECT
          COALESCE(b."attemptId", 'mfs-' || b.id) AS id,
          b.id AS "orderId", b.number AS "orderNumber",
          b."customerName", b.email,
          b."paymentMethod" AS method, 'payment' AS kind,
          COALESCE(b."attemptAmount", b.total) AS amount,
          COALESCE(b."attemptStatus", b."paymentStatus") AS status,
          COALESCE(b."attemptAt", b."createdAt") AS at,
          b."gatewayRef", b."codCollected", b.courier
        FROM base b
        WHERE b."paymentMethod" IN ('BKASH', 'NAGAD')
        UNION ALL
        SELECT
          'cod-' || b.id, b.id, b.number, b."customerName", b.email,
          'COD', 'payment', b.total,
          CASE WHEN b."codCollected" OR b."paymentStatus" = 'PAID'
            THEN 'PAID' ELSE 'PENDING' END,
          b."createdAt", NULL, b."codCollected", b.courier
        FROM base b
        WHERE b."paymentMethod" = 'COD'
        UNION ALL
        SELECT
          'rf-' || b.id, b.id, b.number, b."customerName", b.email,
          b."paymentMethod", 'refund', -b.refunded, 'REFUNDED',
          b."updatedAt", NULL, b."codCollected", b.courier
        FROM base b
        WHERE b.refunded > 0
      )`;

    const dateFilters: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (range?.gte) dateFilters.push(Prisma.sql`t.at >= ${range.gte}`);
    if (range?.lte) dateFilters.push(Prisma.sql`t.at <= ${range.lte}`);
    const listFilters = [...dateFilters];
    if (query.method) listFilters.push(Prisma.sql`t.method = ${query.method}`);
    if (query.status) listFilters.push(Prisma.sql`t.status = ${query.status}`);

    // COD still with the courier: uncollected, non-cancelled COD orders
    const pendingCodWhere: Prisma.OrderWhereInput = {
      tenantId: targetTenantId,
      deletedAt: null,
      paymentMethod: PaymentMethod.COD,
      codCollected: false,
      status: { notIn: [OrderStatus.CANCELLED, OrderStatus.FAILED] },
    };
    if (search) {
      pendingCodWhere.OR = [
        { number: { contains: search, mode: 'insensitive' } },
        { customerName: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        { phone: { contains: search, mode: 'insensitive' } },
      ];
    }
    if (range) pendingCodWhere.createdAt = range;

    const [rows, groups, pendingCod] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{
          id: string;
          orderId: string;
          orderNumber: string;
          customerName: string | null;
          email: string | null;
          method: string;
          kind: 'payment' | 'refund';
          amount: Prisma.Decimal | number | string;
          status: string;
          at: Date;
          gatewayRef: string | null;
          codCollected: boolean;
          courier: string | null;
        }>
      >`${txns}
        SELECT * FROM txns t
        WHERE ${Prisma.join(listFilters, ' AND ')}
        ORDER BY t.at DESC, t.id DESC
        LIMIT ${limit} OFFSET ${skip}`,
      // Grouped totals ignore the method/status selection (search + dates still apply)
      this.prisma.$queryRaw<
        Array<{
          method: string;
          status: string;
          count: bigint | number;
          volume: Prisma.Decimal | number | string | null;
        }>
      >`${txns}
        SELECT t.method, t.status, COUNT(*) AS count,
          SUM(CASE WHEN t.amount > 0 THEN t.amount ELSE 0 END) AS volume
        FROM txns t
        WHERE ${Prisma.join(dateFilters, ' AND ')}
        GROUP BY t.method, t.status`,
      this.prisma.order.aggregate({
        where: pendingCodWhere,
        _sum: { total: true },
        _count: { _all: true },
      }),
    ]);

    const grouped = groups.map((g) => ({
      method: g.method,
      status: g.status,
      count: Number(g.count) || 0,
      volume: Number(g.volume) || 0,
    }));

    const total = grouped
      .filter(
        (g) =>
          (!query.method || g.method === query.method) &&
          (!query.status || g.status === query.status),
      )
      .reduce((s, g) => s + g.count, 0);

    // Record counts per method tab (honour status filter, ignore method filter)
    const methodCounts: Record<string, number> = { all: 0 };
    for (const g of grouped) {
      if (query.status && g.status !== query.status) continue;
      methodCounts.all += g.count;
      methodCounts[g.method] = (methodCounts[g.method] || 0) + g.count;
    }

    const summaryFor = (method: PaymentMethod) => {
      const list = grouped.filter((g) => g.method === method);
      const paid = list.filter((g) => g.status === PaymentStatus.PAID);
      return {
        method,
        volume: paid.reduce((s, g) => s + g.volume, 0),
        paidCount: paid.reduce((s, g) => s + g.count, 0),
        pendingCount: list
          .filter(
            (g) =>
              g.status === PaymentStatus.PENDING ||
              g.status === PaymentStatus.FAILED,
          )
          .reduce((s, g) => s + g.count, 0),
      };
    };
    const summary = [
      PaymentMethod.BKASH,
      PaymentMethod.NAGAD,
      PaymentMethod.COD,
    ].map(summaryFor);

    const parseRef = (gatewayRef: string | null) => {
      if (!gatewayRef) return { senderPhone: '', transactionId: '' };
      try {
        const parsed = JSON.parse(gatewayRef) as {
          senderPhone?: unknown;
          transactionId?: unknown;
        };
        return {
          senderPhone:
            typeof parsed?.senderPhone === 'string' ? parsed.senderPhone : '',
          transactionId:
            typeof parsed?.transactionId === 'string'
              ? parsed.transactionId
              : '',
        };
      } catch {
        return { senderPhone: '', transactionId: gatewayRef };
      }
    };

    const data = rows.map((r) => {
      const { senderPhone, transactionId } = parseRef(r.gatewayRef);
      let ref: string;
      if (r.kind === 'refund') {
        ref = `Refund · ${r.orderNumber}`;
      } else if (r.method === PaymentMethod.COD) {
        ref = r.codCollected
          ? `${r.courier || 'Courier'} remittance`
          : 'Awaiting collection';
      } else {
        ref = transactionId || senderPhone || r.gatewayRef || '—';
      }
      return {
        id: r.id,
        orderId: r.orderId,
        orderNumber: r.orderNumber,
        customer: r.customerName || r.email || '—',
        method: r.method,
        kind: r.kind,
        amount: Number(r.amount) || 0,
        status: r.status,
        at: r.at,
        ref,
        senderPhone,
        transactionId,
        codCollected: r.codCollected,
      };
    });

    const meta = {
      ...ResponseHelper.buildPaginationMeta(total, page, limit),
      counts: methodCounts,
      summary: summary.map((s) =>
        s.method === PaymentMethod.COD
          ? {
              ...s,
              pendingAmount: Number(pendingCod._sum.total) || 0,
              pendingOrders: pendingCod._count._all,
            }
          : { ...s, pendingAmount: 0, pendingOrders: 0 },
      ),
    };

    return ResponseHelper.paginated(
      data,
      meta,
      'Payments retrieved successfully',
    );
  }

  // Retrieve single order with complete timeline, attempts, notes, and items
  async getOrderById(id: string, tenantId?: string) {
    let targetTenantId = tenantId;
    if (!targetTenantId) {
      const defaultTenant = await this.prisma.tenant.findFirst({
        where: { deletedAt: null },
        orderBy: { createdAt: 'asc' },
      });
      targetTenantId = defaultTenant?.id;
    }

    const order = await this.prisma.order.findFirst({
      where: {
        OR: [{ id }, { number: id }],
        ...(targetTenantId ? { tenantId: targetTenantId } : {}),
        deletedAt: null,
      },
      include: {
        items: true,
        shippingAddress: true,
        attempts: {
          orderBy: { createdAt: 'desc' },
        },
        timeline: {
          orderBy: { createdAt: 'asc' },
        },
        notes: {
          orderBy: { createdAt: 'desc' },
        },
        returns: {
          include: {
            items: true,
          },
          orderBy: { createdAt: 'desc' },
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

    if (!order) {
      throw new NotFoundException(`Order with identifier "${id}" not found`);
    }

    return ResponseHelper.success(
      order,
      'Order details retrieved successfully',
    );
  }

  // Update order status, courier tracking, and append audit timeline
  async updateOrderStatus(
    id: string,
    dto: UpdateOrderStatusDto,
    tenantId?: string,
    adminUser?: AuthUser,
  ) {
    const existingOrder = await this.prisma.order.findFirst({
      where: {
        OR: [{ id }, { number: id }],
        ...(tenantId ? { tenantId } : {}),
        deletedAt: null,
      },
    });

    if (!existingOrder) {
      throw new NotFoundException(`Order with identifier "${id}" not found`);
    }

    const adminName = adminUser?.name || adminUser?.email || 'Admin';
    const targetStatus = dto.status ?? existingOrder.status;

    // A closed order has already given its stock back: it cannot be re-opened
    if (
      CLOSED_ORDER_STATUSES.includes(existingOrder.status) &&
      !CLOSED_ORDER_STATUSES.includes(targetStatus)
    ) {
      throw new BadRequestException(
        `This order is ${existingOrder.status.toLowerCase()} and cannot be re-opened. Create a new order instead.`,
      );
    }

    // Derive fulfillment status based on new order status if not explicitly passed
    let derivedFulfillmentStatus = dto.fulfillmentStatus;
    if (!derivedFulfillmentStatus && dto.status) {
      if (dto.status === OrderStatus.DELIVERED) {
        derivedFulfillmentStatus = FulfillmentStatus.FULFILLED;
      } else if (
        dto.status === OrderStatus.SHIPPED ||
        dto.status === OrderStatus.OUT_FOR_DELIVERY
      ) {
        derivedFulfillmentStatus = FulfillmentStatus.PARTIALLY_FULFILLED;
      }
    }

    // COD payment resolution: collected flag must stay in sync with PAID
    let targetPaymentStatus = dto.paymentStatus;
    let codCollected = existingOrder.codCollected;
    const isCod = existingOrder.paymentMethod === PaymentMethod.COD;
    if (
      isCod &&
      (dto.status === OrderStatus.DELIVERED ||
        (!dto.status && existingOrder.status === OrderStatus.DELIVERED)) &&
      !targetPaymentStatus
    ) {
      targetPaymentStatus = PaymentStatus.PAID;
      codCollected = true;
    }
    if (isCod && targetPaymentStatus === PaymentStatus.PAID) {
      codCollected = true;
    }

    const becomingCancelled =
      dto.status === OrderStatus.CANCELLED &&
      existingOrder.status !== OrderStatus.CANCELLED &&
      existingOrder.status !== OrderStatus.REFUNDED &&
      existingOrder.status !== OrderStatus.FAILED;

    // Unpaid cancel → payment cancelled; paid cancel keeps PAID until refund is recorded
    if (becomingCancelled && !targetPaymentStatus) {
      if (
        existingOrder.paymentStatus === PaymentStatus.PAID ||
        existingOrder.paymentStatus === PaymentStatus.PARTIALLY_REFUNDED
      ) {
        // leave payment as-is
      } else {
        targetPaymentStatus = PaymentStatus.CANCELLED;
      }
    }

    const stockEffects = new StockEffects();
    const updatedOrder = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.update({
        where: { id: existingOrder.id },
        data: {
          status: targetStatus,
          ...(derivedFulfillmentStatus
            ? { fulfillmentStatus: derivedFulfillmentStatus }
            : {}),
          ...(targetPaymentStatus
            ? {
                paymentStatus: targetPaymentStatus,
                ...(isCod ? { codCollected } : {}),
              }
            : {}),
          ...(dto.courier ? { courier: dto.courier } : {}),
          ...(dto.trackingNumber ? { trackingNumber: dto.trackingNumber } : {}),
        },
        include: {
          items: true,
          shippingAddress: true,
          attempts: true,
          timeline: {
            orderBy: { createdAt: 'asc' },
          },
        },
      });

      // Append status change event to order timeline
      const statusLabel = dto.status
        ? `Order status updated to ${dto.status.replace(/_/g, ' ').toLowerCase()}`
        : dto.paymentStatus
          ? `Payment status marked as ${dto.paymentStatus.toLowerCase()}`
          : 'Order updated';
      const courier = dto.courier || existingOrder.courier;

      await tx.orderTimeline.create({
        data: {
          orderId: existingOrder.id,
          label: statusLabel,
          by: adminName,
          note:
            dto.note ||
            (dto.trackingNumber
              ? `${courier ? `Courier: ${courier}, ` : ''}Tracking: ${dto.trackingNumber}`
              : undefined),
        },
      });

      if (becomingCancelled) {
        await this.restoreOrderStock(
          tx,
          order,
          StockMovementReason.CORRECTION,
          adminName,
          'Stock restored — order cancelled',
          stockEffects,
        );
      }

      return order;
    });
    this.stock.flushLater(stockEffects);

    // Notify customer from DB templates for key status changes only
    if (dto.status && dto.status !== existingOrder.status) {
      const statusKeyMap: Partial<Record<string, string>> = {
        [OrderStatus.CONFIRMED]: 'ORDER_CONFIRMED',
        [OrderStatus.SHIPPED]: 'ORDER_SHIPPED',
        [OrderStatus.OUT_FOR_DELIVERY]: 'ORDER_SHIPPED',
        [OrderStatus.DELIVERED]: 'ORDER_DELIVERED',
        [OrderStatus.CANCELLED]: 'ORDER_CANCELLED',
        [OrderStatus.FAILED]: 'PAYMENT_FAILED',
      };
      const templateKey = statusKeyMap[dto.status];
      if (templateKey) {
        void (async () => {
          try {
            let customerUserId: string | undefined;
            if (updatedOrder.customerId) {
              const profile = await this.prisma.customerProfile.findUnique({
                where: { id: updatedOrder.customerId },
                select: { userId: true },
              });
              customerUserId = profile?.userId || undefined;
            }
            const tenant = await this.prisma.tenant.findUnique({
              where: { id: updatedOrder.tenantId },
              select: { name: true },
            });
            await this.notificationService.sendFromTemplate({
              tenantId: updatedOrder.tenantId,
              key: templateKey,
              userId: customerUserId,
              emailTo: updatedOrder.email,
              type: 'ORDER',
              link: `/account/orders`,
              vars: {
                customer_name:
                  updatedOrder.shippingAddress?.name ||
                  updatedOrder.customerName ||
                  updatedOrder.email ||
                  '',
                order_number: updatedOrder.number,
                total_amount: `৳${Number(updatedOrder.total || 0).toLocaleString('en-BD')}`,
                store_name: tenant?.name || 'Store',
                payment_method: String(updatedOrder.paymentMethod || '—'),
                courier_name: dto.courier || updatedOrder.courier || 'Courier',
                tracking_number:
                  dto.trackingNumber || updatedOrder.trackingNumber || '—',
                shipping_address: [
                  updatedOrder.shippingAddress?.line1,
                  updatedOrder.shippingAddress?.area,
                  updatedOrder.shippingAddress?.district,
                ]
                  .filter(Boolean)
                  .join(', '),
                items_summary: '',
              },
            });
          } catch (err) {
            this.logger.error('Failed to send status update notification', err);
          }
        })();
      }
    }

    return ResponseHelper.success(
      updatedOrder,
      'Order status updated successfully',
    );
  }

  // Add an internal or customer-facing note to the order
  async addOrderNote(
    id: string,
    dto: AddOrderNoteDto,
    tenantId?: string,
    adminUser?: AuthUser,
  ) {
    const existingOrder = await this.prisma.order.findFirst({
      where: {
        OR: [{ id }, { number: id }],
        ...(tenantId ? { tenantId } : {}),
        deletedAt: null,
      },
    });

    if (!existingOrder) {
      throw new NotFoundException(`Order with identifier "${id}" not found`);
    }

    const adminName = adminUser?.name || adminUser?.email || 'Admin';

    const note = await this.prisma.orderNote.create({
      data: {
        orderId: existingOrder.id,
        text: dto.text,
        internal: dto.internal !== false,
        by: adminName,
      },
    });

    return ResponseHelper.created(note, 'Order note added successfully');
  }

  // Verify or reject manual customer bKash/Nagad payment
  async verifyManualPayment(
    id: string,
    approved: boolean,
    note?: string,
    tenantId?: string,
    user?: AuthUser,
  ) {
    const targetTenantId = await this.resolveTenantId(tenantId);
    const order = await this.prisma.order.findFirst({
      where: {
        OR: [{ id }, { number: id }],
        ...(targetTenantId ? { tenantId: targetTenantId } : {}),
        deletedAt: null,
      },
      include: { attempts: true },
    });

    if (!order) {
      throw new NotFoundException(`Order with identifier "${id}" not found`);
    }

    const actorName = user?.name || user?.email || 'Store Owner';

    if (CLOSED_ORDER_STATUSES.includes(order.status)) {
      throw new BadRequestException(
        `This order is already ${order.status.toLowerCase()}; its payment can no longer be changed.`,
      );
    }

    if (approved) {
      const updated = await this.prisma.order.update({
        where: { id: order.id },
        data: {
          paymentStatus: PaymentStatus.PAID,
          status:
            order.status === OrderStatus.PENDING_PAYMENT
              ? OrderStatus.CONFIRMED
              : order.status,
          timeline: {
            create: {
              label: 'Manual Payment Verified & Approved',
              note: note || `Payment verified by ${actorName}`,
              by: actorName,
            },
          },
        },
        include: {
          items: true,
          shippingAddress: true,
          timeline: { orderBy: { createdAt: 'asc' } },
          attempts: true,
        },
      });

      if (order.attempts.length > 0) {
        await this.prisma.paymentAttempt.update({
          where: { id: order.attempts[0].id },
          data: { status: PaymentStatus.PAID },
        });
      }

      if (order.status === OrderStatus.PENDING_PAYMENT) {
        void (async () => {
          try {
            let customerUserId: string | undefined;
            if (order.customerId) {
              const profile = await this.prisma.customerProfile.findUnique({
                where: { id: order.customerId },
                select: { userId: true },
              });
              customerUserId = profile?.userId || undefined;
            }
            const tenant = await this.prisma.tenant.findUnique({
              where: { id: order.tenantId },
              select: { name: true },
            });
            await this.notificationService.sendFromTemplate({
              tenantId: order.tenantId,
              key: 'ORDER_CONFIRMED',
              userId: customerUserId,
              emailTo: order.email,
              type: 'ORDER',
              link: `/account/orders`,
              vars: {
                customer_name:
                  updated.shippingAddress?.name ||
                  order.customerName ||
                  order.email ||
                  '',
                order_number: order.number,
                total_amount: `৳${Number(order.total || 0).toLocaleString('en-BD')}`,
                store_name: tenant?.name || 'Store',
                payment_method: String(order.paymentMethod || '—'),
              },
            });
          } catch (err) {
            this.logger.error(
              'Failed to send payment-approved notification',
              err,
            );
          }
        })();
      }

      return ResponseHelper.success(
        updated,
        'Payment verified and order updated to PAID successfully',
      );
    } else {
      const stockEffects = new StockEffects();
      const updated = await this.prisma.$transaction(async (tx) => {
        const failed = await tx.order.update({
          where: { id: order.id },
          data: {
            paymentStatus: PaymentStatus.FAILED,
            status: OrderStatus.FAILED,
            timeline: {
              create: {
                label: 'Manual Payment Rejected / Invalid TrxID',
                note: note || `Rejected by ${actorName}`,
                by: actorName,
              },
            },
          },
          include: {
            items: true,
            shippingAddress: true,
            timeline: { orderBy: { createdAt: 'asc' } },
            attempts: true,
          },
        });

        if (order.attempts.length > 0) {
          await tx.paymentAttempt.update({
            where: { id: order.attempts[0].id },
            data: { status: PaymentStatus.FAILED },
          });
        }

        await this.restoreOrderStock(
          tx,
          failed,
          StockMovementReason.CORRECTION,
          actorName,
          'Stock restored — payment rejected',
          stockEffects,
        );

        return failed;
      });
      this.stock.flushLater(stockEffects);

      void (async () => {
        try {
          let customerUserId: string | undefined;
          if (order.customerId) {
            const profile = await this.prisma.customerProfile.findUnique({
              where: { id: order.customerId },
              select: { userId: true },
            });
            customerUserId = profile?.userId || undefined;
          }
          const tenant = await this.prisma.tenant.findUnique({
            where: { id: order.tenantId },
            select: { name: true },
          });
          await this.notificationService.sendFromTemplate({
            tenantId: order.tenantId,
            key: 'PAYMENT_FAILED',
            userId: customerUserId,
            emailTo: order.email,
            type: 'PAYMENT',
            link: `/account/orders`,
            vars: {
              customer_name:
                updated.shippingAddress?.name ||
                order.customerName ||
                order.email ||
                '',
              order_number: order.number,
              total_amount: `৳${Number(order.total || 0).toLocaleString('en-BD')}`,
              store_name: tenant?.name || 'Store',
              payment_method: String(order.paymentMethod || '—'),
            },
          });
        } catch (err) {
          this.logger.error(
            'Failed to send payment-rejected notification',
            err,
          );
        }
      })();

      return ResponseHelper.success(
        updated,
        'Payment marked as rejected/failed',
      );
    }
  }

  /**
   * Record a manual refund (owner already sent money via bKash/Nagad, or COD never collected).
   * Updates refunded amount + payment/order status; optional restock.
   */
  async refundOrder(
    id: string,
    dto: RefundOrderDto,
    tenantId?: string,
    adminUser?: AuthUser,
  ) {
    const existingOrder = await this.prisma.order.findFirst({
      where: {
        OR: [{ id }, { number: id }],
        ...(tenantId ? { tenantId } : {}),
        deletedAt: null,
      },
      include: { items: true },
    });

    if (!existingOrder) {
      throw new NotFoundException(`Order with identifier "${id}" not found`);
    }

    const amount = Number(dto.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Refund amount must be greater than zero');
    }

    const alreadyRefunded = Number(existingOrder.refunded) || 0;
    const total = Number(existingOrder.total) || 0;
    const refundable = Math.max(0, total - alreadyRefunded);
    if (amount > refundable + 0.001) {
      throw new BadRequestException(
        `Maximum refundable amount is ৳${refundable.toLocaleString('en-BD')}`,
      );
    }

    const adminName = adminUser?.name || adminUser?.email || 'Admin';
    const newRefunded = alreadyRefunded + amount;
    const full = newRefunded >= total - 0.001;
    const reason = (dto.reason || 'Customer request').trim();

    const stockEffects = new StockEffects();
    const updated = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.update({
        where: { id: existingOrder.id },
        data: {
          refunded: newRefunded,
          status: full ? OrderStatus.REFUNDED : OrderStatus.PARTIALLY_REFUNDED,
          paymentStatus: full
            ? PaymentStatus.REFUNDED
            : PaymentStatus.PARTIALLY_REFUNDED,
          timeline: {
            create: {
              label: `Refund of ৳${amount.toLocaleString('en-BD')} recorded`,
              note: `${reason}${dto.restock ? ' · stock restored' : ''} (manual payout — no gateway)`,
              by: adminName,
            },
          },
        },
        include: {
          items: true,
          shippingAddress: true,
          attempts: true,
          timeline: { orderBy: { createdAt: 'asc' } },
        },
      });

      if (dto.restock) {
        await this.restoreOrderStock(
          tx,
          order,
          StockMovementReason.RETURN,
          adminName,
          `Stock restored — refund on ${order.number}`,
          stockEffects,
        );
      }

      return order;
    });
    this.stock.flushLater(stockEffects);

    return ResponseHelper.success(
      updated,
      full
        ? 'Full refund recorded on order'
        : 'Partial refund recorded on order',
    );
  }
}
