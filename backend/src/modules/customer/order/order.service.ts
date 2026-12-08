import {
  RestockableOrder,
  StockEffects,
  StockService,
} from '../../../shared/stock/stock.service';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { NotificationService } from '../../notification/notification.service';
import { parseStoreShippingSettings } from '../../../common/constants/shipping.constant';
import { DiscountService } from '../../owner/discount/discount.service';
import { CreateOrderDto } from './dto/create-order.dto';
import {
  FulfillmentStatus,
  OrderChannel,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  StockMovementReason,
} from '../../../../prisma/generated/client';
import { ResponseHelper } from '../../../common/helpers/response.helper';

function asJsonObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

const CUSTOMER_CANCELLABLE: OrderStatus[] = [
  OrderStatus.PENDING_PAYMENT,
  OrderStatus.CONFIRMED,
  OrderStatus.PROCESSING,
];

@Injectable()
export class OrderService {
  private readonly logger = new Logger(OrderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationService: NotificationService,
    private readonly discounts: DiscountService,
    private readonly stock: StockService,
  ) {}

  // Helper to resolve active tenant ID
  private resolveTenantId(tenantId?: string): string {
    if (!tenantId) throw new NotFoundException('Store context is required');
    return tenantId;
  }

  // Helper to resolve customer profile ID if user is authenticated
  private async resolveCustomerId(
    userIdOrCustomerId: string | null | undefined,
    tenantId: string,
  ): Promise<string | null> {
    if (!userIdOrCustomerId) return null;

    // Check direct CustomerProfile ID match
    const profileById = await this.prisma.customerProfile.findFirst({
      where: {
        id: userIdOrCustomerId,
        tenantId,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (profileById) return profileById.id;

    // Check Auth User ID match
    const profileByUserId = await this.prisma.customerProfile.findFirst({
      where: {
        userId: userIdOrCustomerId,
        tenantId,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (profileByUserId) return profileByUserId.id;

    // Auto-upsert customer profile if auth user exists
    const user = await this.prisma.user.findUnique({
      where: { id: userIdOrCustomerId },
    });
    if (user) {
      const userEmail = user.email || `${user.id}@customer.store`;
      const profileName =
        user.name || (user.email ? user.email.split('@')[0] : 'Customer');
      const newProfile = await this.prisma.customerProfile.upsert({
        where: {
          tenantId_email: {
            tenantId,
            email: userEmail,
          },
        },
        update: {
          userId: user.id,
          name: profileName,
        },
        create: {
          tenantId,
          userId: user.id,
          email: userEmail,
          name: profileName,
        },
      });
      return newProfile.id;
    }

    return null;
  }

  // Step-by-step order creation workflow
  async createOrder(
    tenantId: string | undefined,
    userId: string | null | undefined,
    dto: CreateOrderDto,
    guestSession?: string,
  ) {
    // Step 1: Resolve tenant and customer identities
    const resolvedTenantId = this.resolveTenantId(tenantId);
    const resolvedCustomerId = await this.resolveCustomerId(
      userId,
      resolvedTenantId,
    );

    // Step 2: Extract recipient information with fallback to shippingAddress
    const customerName = dto.customerName || dto.shippingAddress?.name;
    const phone = dto.phone || dto.shippingAddress?.phone;
    const email = dto.email || '';

    if (!customerName) {
      throw new BadRequestException('Recipient name is required');
    }
    if (!phone) {
      throw new BadRequestException(
        'Recipient contact phone number is required',
      );
    }
    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException('Order must contain at least one item');
    }
    if (dto.items.length > 100) {
      throw new BadRequestException('Too many items in one order');
    }

    const allowedMethods = new Set<PaymentMethod>([
      PaymentMethod.COD,
      PaymentMethod.BKASH,
      PaymentMethod.NAGAD,
    ]);
    if (!allowedMethods.has(dto.paymentMethod)) {
      throw new BadRequestException(
        'Only Cash on delivery, bKash and Nagad are supported',
      );
    }

    const tenantSettings = await this.prisma.tenant.findUnique({
      where: { id: resolvedTenantId },
      select: { settings: true },
    });
    const settings = asJsonObject(tenantSettings?.settings);
    if (
      !resolvedCustomerId &&
      ((asJsonObject(settings.flags).guest ?? settings.guestCheckout) !==
        true ||
        !guestSession ||
        !/^[0-9a-f-]{36}$/i.test(guestSession))
    ) {
      throw new BadRequestException('Please sign in to place an order');
    }
    const payCfg = asJsonObject(settings.payment);
    const pmCfg = asJsonObject(settings.pm);
    const methodEnabled = {
      [PaymentMethod.COD]:
        typeof payCfg.codEnabled === 'boolean'
          ? payCfg.codEnabled
          : typeof pmCfg.cod === 'boolean'
            ? pmCfg.cod
            : false,
      [PaymentMethod.BKASH]:
        typeof payCfg.bkashEnabled === 'boolean'
          ? payCfg.bkashEnabled
          : typeof pmCfg.bkash === 'boolean'
            ? pmCfg.bkash
            : false,
      [PaymentMethod.NAGAD]:
        typeof payCfg.nagadEnabled === 'boolean'
          ? payCfg.nagadEnabled
          : typeof pmCfg.nagad === 'boolean'
            ? pmCfg.nagad
            : false,
    };
    const enabledForMethod =
      dto.paymentMethod === PaymentMethod.COD ||
      dto.paymentMethod === PaymentMethod.BKASH ||
      dto.paymentMethod === PaymentMethod.NAGAD
        ? methodEnabled[dto.paymentMethod]
        : false;
    if (!enabledForMethod) {
      throw new BadRequestException(
        `${dto.paymentMethod} is not enabled for this store`,
      );
    }

    const isManualMfs =
      dto.paymentMethod === PaymentMethod.BKASH ||
      dto.paymentMethod === PaymentMethod.NAGAD;
    if (isManualMfs) {
      const sender = String(dto.senderPhone || '').trim();
      const trx = String(dto.transactionId || '').trim();
      if (!sender || !/^01[3-9]\d{8}$/.test(sender.replace(/-/g, ''))) {
        throw new BadRequestException(
          'A valid sender mobile number is required for bKash/Nagad',
        );
      }
      if (!trx || trx.length < 5) {
        throw new BadRequestException(
          'Transaction ID (TrxID) is required for bKash/Nagad',
        );
      }
    }

    const isCod = dto.paymentMethod === PaymentMethod.COD;
    const preordersOn = await this.stock.preordersEnabled(resolvedTenantId);
    // Variants that dropped to their low-stock threshold with this order
    const lowStockCrossed = new Set<string>();
    const createdOrder = await this.prisma.$transaction(async (tx) => {
      // Serialize tenant order numbering and coupon usage checks until commit.
      await tx.$queryRaw`SELECT id FROM tenants WHERE id = ${resolvedTenantId} FOR UPDATE`;
      const count = await tx.order.count({
        where: { tenantId: resolvedTenantId },
      });
      const orderNumber = `OR-${10500 + count}`;
      const variants = await tx.productVariant.findMany({
        where: {
          id: {
            in: dto.items.flatMap((item) =>
              item.variantId ? [item.variantId] : [],
            ),
          },
          enabled: true,
          deletedAt: null,
          product: {
            tenantId: resolvedTenantId,
            deletedAt: null,
            status: 'PUBLISHED',
          },
        },
        include: {
          product: {
            select: {
              title: true,
              preorder: true,
              images: { orderBy: { order: 'asc' }, take: 1 },
            },
          },
        },
      });
      const items = dto.items.map((item) => {
        const variant = variants.find(
          (v) => v.id === item.variantId && v.productId === item.productId,
        );
        if (
          !variant ||
          !Number.isSafeInteger(item.qty) ||
          item.qty < 1 ||
          item.qty > 1000
        ) {
          throw new BadRequestException('Invalid item in checkout');
        }
        return {
          productId: variant.productId,
          variantId: variant.id,
          title: variant.product.title,
          image: variant.product.images[0]?.url,
          color: variant.color,
          size: variant.size,
          sku: variant.sku,
          price: Number(variant.salePrice ?? variant.price),
          qty: item.qty,
        };
      });
      const subtotal = Number(
        items.reduce((sum, item) => sum + item.price * item.qty, 0).toFixed(2),
      );
      const coupon = dto.couponCode
        ? (
            await this.discounts.applyDiscount(
              {
                code: dto.couponCode,
                subtotal,
                customerEmail: email,
              },
              resolvedCustomerId ?? undefined,
              resolvedTenantId,
              tx,
            )
          ).data
        : undefined;
      const rates = parseStoreShippingSettings(settings.shipping);
      if (!rates) {
        throw new BadRequestException(
          'Store delivery rates are not configured',
        );
      }
      const pickup = dto.shippingMethod === 'Store pickup';
      if (pickup && !rates.pickup) {
        throw new BadRequestException('Store pickup is unavailable');
      }
      const free =
        (rates.freeDeliveryThreshold ?? 0) > 0 &&
        subtotal >= (rates.freeDeliveryThreshold ?? 0);
      const inside =
        dto.shippingAddress.district.trim().toLowerCase() === 'dhaka';
      const shipping =
        pickup || free || coupon?.isFreeShipping
          ? 0
          : inside
            ? rates.insideDhaka
            : rates.outsideDhaka;
      const discount = coupon?.discountAmount ?? 0;
      const flags = asJsonObject(settings.flags);
      const rate = Number(flags.vatRate ?? settings.vatRate ?? 0);
      if (!Number.isFinite(rate) || rate < 0 || rate > 100)
        throw new BadRequestException('Invalid store VAT rate');
      const included = (flags.vatIncl ?? settings.vatIncluded) === true;
      const taxable =
        subtotal - discount + (flags.vatShip === true ? shipping : 0);
      const tax = Number(
        ((taxable * rate) / (included ? 100 + rate : 100)).toFixed(2),
      );
      const total = Number(
        (subtotal - discount + shipping + (included ? 0 : tax)).toFixed(2),
      );
      if (Number(dto.total.toFixed(2)) !== total)
        throw new BadRequestException(
          'Checkout total changed. Refresh your cart.',
        );
      // 5.1: Take the items out of stock (row-locked, written to the ledger).
      // Normal products need the units on hand; pre-order products (store
      // switch on) may go below zero: those units wait for stock.
      const lineItems: Array<
        (typeof items)[number] & { backorderedQty: number }
      > = [];
      const soldByProduct = new Map<string, number>();
      for (const item of items) {
        const variant = variants.find((v) => v.id === item.variantId)!;
        const preorder = preordersOn && variant.product.preorder;
        const { before, after } = await this.stock.change(tx, {
          tenantId: resolvedTenantId,
          variantId: variant.id,
          delta: -item.qty,
          reason: StockMovementReason.ORDER,
          ref: orderNumber,
          note: 'Order placed',
          by: 'Customer',
          requireAvailable: !preorder,
          unavailableMessage: 'Item stock changed. Refresh your cart.',
        });
        lineItems.push({
          ...item,
          backorderedQty: preorder
            ? Math.max(0, item.qty - Math.max(0, before))
            : 0,
        });
        soldByProduct.set(
          item.productId,
          (soldByProduct.get(item.productId) ?? 0) + item.qty,
        );
        const threshold = variant.lowStockThreshold ?? 5;
        if (before > threshold && after <= threshold)
          lowStockCrossed.add(variant.id);
      }
      for (const [productId, qty] of soldByProduct) {
        await tx.product.update({
          where: { id: productId },
          data: { sold: { increment: qty } },
        });
      }
      const hasPreorderItems = lineItems.some((i) => i.backorderedQty > 0);

      // 5.2: Create main order record with linked address, items, and timeline
      const order = await tx.order.create({
        data: {
          tenantId: resolvedTenantId,
          number: orderNumber,
          customerId: resolvedCustomerId,
          customerName,
          email,
          phone,
          subtotal,
          discount,
          shipping,
          tax,
          total,
          status: isCod ? OrderStatus.CONFIRMED : OrderStatus.PENDING_PAYMENT,
          fulfillmentStatus: FulfillmentStatus.UNFULFILLED,
          // Never trust client-paid for checkout; owner verifies MFS / collects COD
          paymentStatus: PaymentStatus.PENDING,
          paymentMethod: dto.paymentMethod,
          couponCode: dto.couponCode,
          channel: OrderChannel.ONLINE,
          shippingMethod: dto.shippingMethod,
          customerNote: dto.customerNote,

          // Link delivery shipping address
          shippingAddress: {
            create: {
              name: dto.shippingAddress.name,
              phone: dto.shippingAddress.phone,
              line1: dto.shippingAddress.line1,
              area: dto.shippingAddress.area,
              district: dto.shippingAddress.district,
            },
          },

          // Link line items with safe foreign keys
          items: {
            create: lineItems,
          },

          // Create initial audit timeline events
          timeline: {
            create: [
              {
                label: 'Order placed by customer',
                by: 'Customer',
              },
              ...(hasPreorderItems
                ? [
                    {
                      label:
                        'Includes pre-order items — ships when stock arrives',
                      by: 'System',
                    },
                  ]
                : []),
              ...(isCod
                ? [
                    {
                      label: 'Order confirmed (Cash on delivery)',
                      by: 'System',
                    },
                  ]
                : [
                    {
                      label: `Manual ${dto.paymentMethod} payment submitted`,
                      note: `Sender Phone: ${String(dto.senderPhone || '').trim()}, TrxID: ${String(dto.transactionId || '').trim()} (Awaiting owner verification)`,
                      by: 'Customer',
                    },
                  ]),
            ],
          },
        },
        include: {
          shippingAddress: true,
          items: true,
          timeline: true,
        },
      });

      // Record manual payment attempt if bKash or Nagad was selected
      if (
        dto.paymentMethod === PaymentMethod.BKASH ||
        dto.paymentMethod === PaymentMethod.NAGAD
      ) {
        await tx.paymentAttempt.create({
          data: {
            orderId: order.id,
            method: dto.paymentMethod,
            amount: total,
            status: PaymentStatus.PENDING,
            gatewayRef: JSON.stringify({
              senderPhone: String(dto.senderPhone || '').trim(),
              transactionId: String(dto.transactionId || '').trim(),
            }),
          },
        });
      }

      // 4.3: Track coupon redemption if discount was applied
      if (coupon) {
        const discountRecord = await tx.discount.findFirst({
          where: {
            tenantId: resolvedTenantId,
            id: coupon.discountId,
            deletedAt: null,
          },
        });

        if (discountRecord) {
          await tx.discountRedemption.create({
            data: {
              tenantId: resolvedTenantId,
              discountId: discountRecord.id,
              orderId: order.id,
              userId: resolvedCustomerId,
              customerEmail: email || null,
              discountedAmount: discount,
            },
          });

          await tx.discount.update({
            where: { id: discountRecord.id },
            data: {
              usedCount: { increment: 1 },
              revenue: { increment: order.total },
            },
          });
        }
      }

      if (resolvedCustomerId || guestSession) {
        await tx.cartItem.deleteMany({
          where: {
            cart: {
              tenantId: resolvedTenantId,
              customerId: resolvedCustomerId,
              ...(!resolvedCustomerId ? { sessionToken: guestSession } : {}),
            },
            savedForLater: false,
            variantId: { in: items.map((item) => item.variantId) },
          },
        });
      }
      return order;
    });

    this.logger.log(
      `Order ${createdOrder.number} created successfully for tenant ${resolvedTenantId}`,
    );

    // Trigger Notification Events asynchronously (does not block order response)
    void (async () => {
      try {
        const toNum = (v: unknown) => Number(v) || 0;
        const customerDisplayName =
          createdOrder.shippingAddress?.name ||
          createdOrder.customerName ||
          createdOrder.email ||
          '';

        const tenant = await this.prisma.tenant.findUnique({
          where: { id: resolvedTenantId },
          select: { name: true },
        });

        // Resolve User id for in-app notify (CustomerProfile.id ≠ User.id)
        let customerUserId: string | undefined;
        if (createdOrder.customerId) {
          const profile = await this.prisma.customerProfile.findUnique({
            where: { id: createdOrder.customerId },
            select: { userId: true },
          });
          customerUserId = profile?.userId || undefined;
        }
        if (!customerUserId && userId) {
          customerUserId = userId;
        }

        const itemsSummary = (createdOrder.items || [])
          .map((item) => item.title)
          .filter(Boolean)
          .slice(0, 4)
          .join(', ');
        const shippingAddress = [
          createdOrder.shippingAddress?.line1,
          createdOrder.shippingAddress?.area,
          createdOrder.shippingAddress?.district,
        ]
          .filter(Boolean)
          .join(', ');
        const orderVars = {
          customer_name: customerDisplayName,
          order_number: createdOrder.number,
          total_amount: `৳${toNum(createdOrder.total).toLocaleString('en-BD')}`,
          items_summary: itemsSummary || 'Items',
          shipping_address: shippingAddress || '—',
          store_name: tenant?.name || 'Store',
          payment_method: String(createdOrder.paymentMethod || '—'),
        };

        const staffMembers = await this.prisma.tenantMember.findMany({
          where: {
            tenantId: resolvedTenantId,
            deletedAt: null,
            status: 'active',
          },
          include: { user: true },
        });

        for (const member of staffMembers) {
          if (!member.userId) continue;
          await this.notificationService.sendFromTemplate({
            tenantId: resolvedTenantId,
            key: 'NEW_ORDER',
            userId: member.userId,
            emailTo: member.user?.email,
            type: 'ORDER',
            link: `/admin/orders`,
            vars: orderVars,
          });
        }

        // COD is confirmed immediately; manual MFS waits for owner verify → ORDER_CONFIRMED
        if (isCod) {
          await this.notificationService.sendFromTemplate({
            tenantId: resolvedTenantId,
            key: 'ORDER_CONFIRMED',
            userId: customerUserId,
            emailTo: createdOrder.email,
            type: 'ORDER',
            link: `/account/orders`,
            vars: orderVars,
          });
        }

        for (const item of dto.items) {
          if (!item.variantId) continue;
          const variant = await this.prisma.productVariant.findUnique({
            where: { id: item.variantId },
            include: { product: true },
          });

          if (!variant || !lowStockCrossed.has(variant.id)) continue;

          const owners = staffMembers.filter((m) => m.isOwner);
          const variantName = `${variant.color ? `${variant.color} - ` : ''}${variant.size || variant.sku || 'Default'}`;
          for (const owner of owners) {
            await this.notificationService.sendFromTemplate({
              tenantId: resolvedTenantId,
              key: 'LOW_STOCK',
              userId: owner.userId,
              emailTo: owner.user?.email,
              type: 'INVENTORY',
              link: `/admin/inventory`,
              vars: {
                product_title:
                  variant.product?.title || 'Product title unavailable',
                variant_name: variantName,
                remaining_stock: String(variant.stock),
              },
            });
          }
        }
      } catch (err) {
        this.logger.error('Failed to dispatch order notifications', err);
      }
    })();

    return ResponseHelper.created(createdOrder, 'Order created successfully');
  }

  // Fetch all orders for a specific customer
  /**
   * Order history of the signed-in customer.
   * With `page`/`limit`: one page (newest first) and `meta` with tab counts.
   * Without them: every order (legacy behaviour, kept for older clients).
   * `group`: all | active | delivered | returns | cancelled.
   */
  async getCustomerOrders(
    userId: string,
    tenantId?: string,
    opts: { page?: number; limit?: number; group?: string } = {},
  ) {
    const resolvedTenantId = this.resolveTenantId(tenantId);
    const customerId = await this.resolveCustomerId(userId, resolvedTenantId);

    // Look up user email to also match orders placed with customer's email
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    const userEmail = user?.email;

    // Orders of this customer: by customer ID or by account email
    const ownerWhere: Prisma.OrderWhereInput = {
      tenantId: resolvedTenantId,
      deletedAt: null,
      ...(customerId || userEmail
        ? {
            OR: [
              ...(customerId ? [{ customerId }] : []),
              ...(userEmail
                ? [
                    {
                      email: {
                        equals: userEmail,
                        mode: 'insensitive' as const,
                      },
                    },
                  ]
                : []),
            ],
          }
        : { id: 'impossible_empty_match' }),
    };

    const groups: Record<string, OrderStatus[]> = {
      active: [
        OrderStatus.PENDING_PAYMENT,
        OrderStatus.CONFIRMED,
        OrderStatus.PROCESSING,
        OrderStatus.PACKED,
        OrderStatus.SHIPPED,
        OrderStatus.OUT_FOR_DELIVERY,
      ],
      delivered: [OrderStatus.DELIVERED],
      returns: [
        OrderStatus.RETURN_REQUESTED,
        OrderStatus.RETURNED,
        OrderStatus.REFUNDED,
        OrderStatus.PARTIALLY_REFUNDED,
      ],
      cancelled: [OrderStatus.CANCELLED, OrderStatus.FAILED],
    };
    const group = (opts.group || 'all').toLowerCase();
    const where: Prisma.OrderWhereInput = groups[group]
      ? { AND: [ownerWhere, { status: { in: groups[group] } }] }
      : ownerWhere;

    const paginate = opts.page !== undefined || opts.limit !== undefined;
    const page = Math.max(1, Math.floor(Number(opts.page) || 1));
    const limit = Math.min(
      100,
      Math.max(1, Math.floor(Number(opts.limit) || 10)),
    );

    const [orders, total, byStatus] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: {
          shippingAddress: true,
          items: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...(paginate ? { skip: (page - 1) * limit, take: limit } : {}),
      }),
      this.prisma.order.count({ where }),
      this.prisma.order.groupBy({
        by: ['status'],
        where: ownerWhere,
        _count: { _all: true },
      }),
    ]);

    // Tab counts (ignore the selected tab)
    const counts: Record<string, number> = {
      all: 0,
      active: 0,
      delivered: 0,
      returns: 0,
      cancelled: 0,
    };
    byStatus.forEach((row) => {
      counts.all += row._count._all;
      for (const [key, statuses] of Object.entries(groups)) {
        if (statuses.includes(row.status)) counts[key] += row._count._all;
      }
    });

    const meta = {
      ...ResponseHelper.buildPaginationMeta(
        total,
        paginate ? page : 1,
        paginate ? limit : Math.max(total, 1),
      ),
      counts,
    };
    return ResponseHelper.paginated(
      orders,
      meta,
      'Customer orders retrieved successfully',
    );
  }

  async track(number: string, phone: string, tenantId: string) {
    const normalize = (value: string) =>
      value.replace(/[\s()-]/g, '').replace(/^\+?880/, '0');
    if (
      !tenantId ||
      typeof number !== 'string' ||
      typeof phone !== 'string' ||
      number.length > 80 ||
      !/^01\d{9}$/.test(normalize(phone))
    ) {
      throw new NotFoundException('Order not found');
    }
    const order = await this.prisma.order.findFirst({
      where: { tenantId, number: number.trim().toUpperCase(), deletedAt: null },
      select: { number: true, status: true, phone: true },
    });
    if (!order?.phone || normalize(order.phone) !== normalize(phone))
      throw new NotFoundException('Order not found');
    return ResponseHelper.success({
      number: order.number,
      status: order.status.toLowerCase(),
    });
  }

  // Fetch details of a specific order by its order number
  async getOrderByNumber(
    orderNumber: string,
    tenantId?: string,
    userId?: string,
  ) {
    if (!orderNumber) {
      throw new BadRequestException('Order number is required');
    }

    const resolvedTenantId = this.resolveTenantId(tenantId);

    // Step 1: Find the exact order using order number and tenant ID
    // Step 2: Include items, delivery shipping address, timeline, and payment history
    const order = await this.prisma.order.findUnique({
      where: {
        tenantId_number: {
          tenantId: resolvedTenantId,
          number: orderNumber,
        },
      },
      include: {
        shippingAddress: true,
        items: true,
        timeline: {
          orderBy: {
            createdAt: 'asc',
          },
        },
        attempts: true,
      },
    });

    if (!order || order.deletedAt) {
      throw new NotFoundException(`Order #${orderNumber} not found`);
    }

    if (
      !userId ||
      !order.customerId ||
      order.customerId !==
        (await this.resolveCustomerId(userId, resolvedTenantId))
    ) {
      throw new NotFoundException('Order not found');
    }

    return ResponseHelper.success(
      order,
      'Order details retrieved successfully',
    );
  }

  /** Put the order's units back into stock (each unit at most once). */
  private async restoreOrderStock(
    tx: Prisma.TransactionClient,
    order: RestockableOrder,
    by: string,
    effects: StockEffects,
  ) {
    await this.stock.restockOrder(
      tx,
      order,
      {
        reason: StockMovementReason.CORRECTION,
        by,
        note: 'Stock restored — customer cancelled order',
      },
      effects,
    );
  }

  /**
   * Customer self-cancel before pack/ship. Restores stock.
   * Prepaid (paid) orders stay PAID until the owner records a manual refund.
   */
  async cancelOrder(
    orderNumberOrId: string,
    userId: string,
    tenantId?: string,
  ) {
    const resolvedTenantId = this.resolveTenantId(tenantId);
    const customerId = await this.resolveCustomerId(userId, resolvedTenantId);

    if (!customerId) {
      throw new NotFoundException('Customer profile not found');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, name: true },
    });

    const order = await this.prisma.order.findFirst({
      where: {
        tenantId: resolvedTenantId,
        deletedAt: null,
        OR: [{ id: orderNumberOrId }, { number: orderNumberOrId }],
      },
      include: { items: true, shippingAddress: true },
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    const ownsByProfile = order.customerId === customerId;
    const ownsByEmail =
      !!user?.email &&
      !!order.email &&
      order.email.toLowerCase() === user.email.toLowerCase();
    if (!ownsByProfile && !ownsByEmail) {
      throw new NotFoundException('Order not found');
    }

    if (!CUSTOMER_CANCELLABLE.includes(order.status)) {
      throw new BadRequestException(
        'This order can no longer be cancelled. Contact the store if you need help.',
      );
    }

    const actorName = user?.name || user?.email || 'Customer';
    const wasPaid =
      order.paymentStatus === PaymentStatus.PAID ||
      order.paymentStatus === PaymentStatus.PARTIALLY_REFUNDED;

    const stockEffects = new StockEffects();
    const updated = await this.prisma.$transaction(async (tx) => {
      const cancelled = await tx.order.update({
        where: { id: order.id },
        data: {
          status: OrderStatus.CANCELLED,
          paymentStatus: wasPaid
            ? order.paymentStatus
            : PaymentStatus.CANCELLED,
          timeline: {
            create: {
              label: wasPaid
                ? 'Order cancelled by customer — prepaid amount pending manual refund'
                : 'Order cancelled by customer — stock restored',
              by: actorName,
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

      await this.restoreOrderStock(tx, cancelled, actorName, stockEffects);
      return cancelled;
    });
    this.stock.flushLater(stockEffects);

    void (async () => {
      try {
        const tenant = await this.prisma.tenant.findUnique({
          where: { id: updated.tenantId },
          select: { name: true },
        });
        await this.notificationService.sendFromTemplate({
          tenantId: updated.tenantId,
          key: 'ORDER_CANCELLED',
          userId,
          emailTo: updated.email,
          type: 'ORDER',
          link: `/account/orders`,
          vars: {
            customer_name:
              updated.shippingAddress?.name ||
              updated.customerName ||
              updated.email ||
              '',
            order_number: updated.number,
            total_amount: `৳${Number(updated.total || 0).toLocaleString('en-BD')}`,
            store_name: tenant?.name || 'Store',
            payment_method: String(updated.paymentMethod || '—'),
          },
        });
      } catch (err) {
        this.logger.error('Failed to send cancel notification', err);
      }
    })();

    return ResponseHelper.success(updated, 'Order cancelled successfully');
  }
}
