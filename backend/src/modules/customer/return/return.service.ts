import { Prisma } from '../../../../prisma/generated/client';
import {
  Injectable,
  Logger,
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { NotificationService } from '../../notification/notification.service';
import { ResponseHelper } from '../../../common/helpers/response.helper';
import { CreateReturnDto } from './dto/create-return.dto';
import {
  NotFoundException,
  ConflictException,
} from '../../../common/exceptions/business.exception';
import {
  OrderStatus,
  ReturnResolution,
  ReturnStatus,
} from '../../../../prisma/generated/client';

/** Returns that are still being handled; a second request must wait for them. */
const OPEN_RETURN_STATUSES: ReturnStatus[] = [
  ReturnStatus.REQUESTED,
  ReturnStatus.APPROVED,
  ReturnStatus.IN_TRANSIT,
  ReturnStatus.RECEIVED,
];

const norm = (v?: string | null) => (v ?? '').trim().toLowerCase();

@Injectable()
export class ReturnService {
  private readonly logger = new Logger(ReturnService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationService: NotificationService,
  ) {}

  // Helper to resolve tenant ID from token or fallback to active tenant
  private async resolveTenantId(tenantId?: string): Promise<string> {
    if (tenantId) return tenantId;

    const activeTenant = await this.prisma.tenant.findFirst({
      where: { deletedAt: null },
      orderBy: { createdAt: 'asc' },
    });

    if (!activeTenant) {
      throw new ConflictException('Tenant could not be resolved.');
    }

    return activeTenant.id;
  }

  // Helper to resolve customer profile ID from authenticated user
  private async resolveCustomerId(
    userId: string | undefined | null,
    tenantId: string,
  ): Promise<string | null> {
    if (!userId) return null;

    const profile = await this.prisma.customerProfile.findFirst({
      where: {
        userId,
        tenantId,
        deletedAt: null,
      },
    });

    return profile?.id || null;
  }

  // POST /api/v1/customer/returns - Submit a new return/refund request
  async createReturn(
    tenantId: string | undefined,
    userId: string | undefined,
    dto: CreateReturnDto,
  ) {
    const resolvedTenantId = await this.resolveTenantId(tenantId);

    // 1. Only a signed-in customer, and only for their own order
    if (!userId) {
      throw new UnauthorizedException('Please sign in to request a return.');
    }
    const ownerScope = await this.resolveOwnerOrderScope(
      userId,
      resolvedTenantId,
    );
    if (!ownerScope) {
      throw new NotFoundException('Order');
    }

    const order = await this.prisma.order.findFirst({
      where: {
        AND: [
          { OR: [{ id: dto.orderId }, { number: dto.orderId }] },
          ownerScope,
        ],
        tenantId: resolvedTenantId,
        deletedAt: null,
      },
      include: {
        items: true,
      },
    });

    if (!order) {
      // Same answer whether the order does not exist or is someone else's
      throw new NotFoundException('Order');
    }

    // 2. Only delivered orders, and one open request per order at a time
    if (order.status !== OrderStatus.DELIVERED) {
      throw new BadRequestException(
        'Returns can only be requested for delivered orders.',
      );
    }
    const openReturn = await this.prisma.returnRequest.findFirst({
      where: {
        tenantId: resolvedTenantId,
        orderId: order.id,
        deletedAt: null,
        status: { in: OPEN_RETURN_STATUSES },
      },
      select: { id: true },
    });
    if (openReturn) {
      throw new ConflictException(
        'A return request for this order is already being processed.',
      );
    }

    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException(
        'At least one item must be selected for return.',
      );
    }

    // 3. Every item must be an item of this order; price and details come
    //    from the order (what was paid), never from the request
    const remaining = new Map(order.items.map((i) => [i.id, i.qty]));
    const items = dto.items.map((reqItem) => {
      const match =
        (reqItem.orderItemId
          ? order.items.find((i) => i.id === reqItem.orderItemId)
          : undefined) ??
        order.items.find(
          (i) =>
            (remaining.get(i.id) ?? 0) > 0 &&
            norm(i.title) === norm(reqItem.title) &&
            norm(i.size) === norm(reqItem.size) &&
            norm(i.color) === norm(reqItem.color),
        );
      if (!match) {
        throw new BadRequestException(
          `"${reqItem.title}" is not part of this order.`,
        );
      }
      const qty = Math.max(1, Math.floor(Number(reqItem.qty) || 1));
      const left = remaining.get(match.id) ?? 0;
      if (qty > left) {
        throw new BadRequestException(
          `You can return at most ${match.qty} of "${match.title}".`,
        );
      }
      remaining.set(match.id, left - qty);
      return {
        title: match.title,
        image: match.image || null,
        qty,
        price: Number(match.price) || 0,
        size: match.size || null,
        color: match.color || null,
      };
    });

    const totalAmount = items.reduce((sum, i) => sum + i.price * i.qty, 0);

    const customerName =
      dto.customerName?.trim() || order.customerName || 'Customer';

    // 4. Create the ReturnRequest along with ReturnItems and initial ReturnTimeline
    const returnRequest = await this.prisma.$transaction(async (tx) => {
      const created = await tx.returnRequest.create({
        data: {
          tenantId: resolvedTenantId,
          orderId: order.id,
          customerName,
          reason: dto.reason.trim(),
          details: dto.details?.trim() || null,
          photos: dto.photos || [],
          resolution: dto.resolution || ReturnResolution.REFUND,
          status: ReturnStatus.REQUESTED,
          amount: totalAmount,
          items: {
            create: items,
          },
          timeline: {
            create: {
              label: 'Return request submitted',
              by: customerName,
              note: dto.reason.trim(),
            },
          },
        },
        include: {
          items: true,
          timeline: {
            orderBy: { createdAt: 'desc' },
          },
          order: {
            select: {
              id: true,
              number: true,
              status: true,
              total: true,
              createdAt: true,
            },
          },
        },
      });

      return created;
    });

    // Notify store owner & active staff members about Return Request (In-App)
    void (async () => {
      try {
        const staffWithUsers = await this.prisma.tenantMember.findMany({
          where: {
            tenantId: resolvedTenantId,
            deletedAt: null,
            status: 'active',
          },
          include: { user: true },
        });
        const tenant = await this.prisma.tenant.findUnique({
          where: { id: resolvedTenantId },
          select: { name: true },
        });
        for (const member of staffWithUsers) {
          if (!member.userId) continue;
          await this.notificationService.sendFromTemplate({
            tenantId: resolvedTenantId,
            key: 'RETURN_REQUESTED',
            userId: member.userId,
            emailTo: member.user?.email,
            type: 'ORDER',
            link: `/admin/returns`,
            vars: {
              customer_name: customerName,
              order_number: order.number,
              return_reason: dto.reason.trim(),
              store_name: tenant?.name || 'Store',
            },
          });
        }
      } catch (err) {
        this.logger.error(
          'Failed to dispatch return request notification',
          err,
        );
      }
    })();

    return ResponseHelper.created(
      returnRequest,
      'Return request submitted successfully',
    );
  }

  /**
   * Ownership scope for customer-facing return reads: only returns on orders
   * that belong to the signed-in customer (by profile or account email).
   * Returns null when the caller cannot be identified, so callers must deny.
   */
  private async resolveOwnerOrderScope(
    userId: string | undefined,
    tenantId: string,
  ): Promise<Prisma.OrderWhereInput | null> {
    if (!userId) return null;

    const customerId = await this.resolveCustomerId(userId, tenantId);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    const userEmail = user?.email || undefined;

    if (!customerId && !userEmail) return null;

    return {
      OR: [
        ...(customerId ? [{ customerId }] : []),
        ...(userEmail
          ? [{ email: { equals: userEmail, mode: 'insensitive' as const } }]
          : []),
      ],
    };
  }

  // GET /api/v1/customer/returns - Return requests of the signed-in customer (paginated)
  async getCustomerReturns(
    tenantId?: string,
    userId?: string,
    orderIdFilter?: string,
    pageInput?: number,
    limitInput?: number,
  ) {
    const resolvedTenantId = await this.resolveTenantId(tenantId);
    const page = Math.max(1, Math.floor(Number(pageInput) || 1));
    const limit = Math.min(
      100,
      Math.max(1, Math.floor(Number(limitInput) || 20)),
    );

    // Never expose returns to an unidentified caller
    const ownerScope = await this.resolveOwnerOrderScope(
      userId,
      resolvedTenantId,
    );
    if (!ownerScope) {
      return ResponseHelper.paginated(
        [],
        ResponseHelper.buildPaginationMeta(0, page, limit),
        'Customer return requests retrieved successfully',
      );
    }

    // An order filter only narrows the customer's own returns
    const orderFilter = orderIdFilter?.trim();
    const where: Prisma.ReturnRequestWhereInput = {
      tenantId: resolvedTenantId,
      deletedAt: null,
      order: orderFilter
        ? {
            AND: [
              ownerScope,
              { OR: [{ id: orderFilter }, { number: orderFilter }] },
            ],
          }
        : ownerScope,
    };

    const [total, returns] = await this.prisma.$transaction([
      this.prisma.returnRequest.count({ where }),
      this.prisma.returnRequest.findMany({
        where,
        include: {
          items: true,
          timeline: {
            orderBy: { createdAt: 'desc' },
          },
          order: {
            select: {
              id: true,
              number: true,
              status: true,
              total: true,
              createdAt: true,
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return ResponseHelper.paginated(
      returns,
      ResponseHelper.buildPaginationMeta(total, page, limit),
      'Customer return requests retrieved successfully',
    );
  }

  // GET /api/v1/customer/returns/:id - Retrieve specific return request details and timeline
  async getReturnById(id: string, tenantId?: string, userId?: string) {
    const resolvedTenantId = await this.resolveTenantId(tenantId);

    // Never expose a return to an unidentified caller
    const ownerScope = await this.resolveOwnerOrderScope(
      userId,
      resolvedTenantId,
    );
    if (!ownerScope) {
      throw new NotFoundException('Return request');
    }

    const returnRequest = await this.prisma.returnRequest.findFirst({
      where: {
        id,
        tenantId: resolvedTenantId,
        deletedAt: null,
        order: ownerScope,
      },
      include: {
        items: true,
        timeline: {
          orderBy: { createdAt: 'desc' },
        },
        order: {
          select: {
            id: true,
            number: true,
            status: true,
            paymentStatus: true,
            fulfillmentStatus: true,
            total: true,
            createdAt: true,
            shippingAddress: true,
          },
        },
      },
    });

    if (!returnRequest) {
      throw new NotFoundException('Return request');
    }

    return ResponseHelper.success(
      returnRequest,
      'Return request details retrieved successfully',
    );
  }
}
