import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationService } from '../../modules/notification/notification.service';
import {
  OrderStatus,
  Prisma,
  StockMovementReason,
} from '../../../prisma/generated/client';

type Tx = Prisma.TransactionClient;

/** Orders in these states no longer hold stock and can never be re-opened. */
export const CLOSED_ORDER_STATUSES: OrderStatus[] = [
  OrderStatus.CANCELLED,
  OrderStatus.FAILED,
  OrderStatus.REFUNDED,
];

const SETTINGS_CACHE_MS = 30_000;

/**
 * Side effects collected inside a transaction and sent after it commits
 * (notifications must never fire for a transaction that rolls back).
 */
export class StockEffects {
  /** Orders whose pre-order items all became available */
  readonly readyOrderIds = new Set<string>();
  /** Variants that now have sellable stock (for back-in-stock alerts) */
  readonly availableVariantIds = new Set<string>();
}

export interface StockChange {
  tenantId: string;
  variantId: string;
  /** Relative change (+ adds, - removes) */
  delta?: number;
  /** Absolute target value (used by "set" adjustments) */
  setTo?: number;
  reason: StockMovementReason;
  ref?: string | null;
  note?: string | null;
  by?: string | null;
  /** Removing more than is on hand throws (normal, non pre-order sale) */
  requireAvailable?: boolean;
  /** Message for requireAvailable failures */
  unavailableMessage?: string;
}

export interface RestockableOrder {
  id: string;
  number: string;
  tenantId: string;
  items: Array<{
    id: string;
    productId?: string | null;
    variantId: string | null;
    qty: number;
    restockedQty: number;
    backorderedQty: number;
  }>;
}

/**
 * The single place where variant stock changes. Every change:
 *  - locks the variant row (no lost updates between concurrent writers),
 *  - writes a stock movement (the ledger always explains the number),
 *  - re-allocates waiting pre-orders when stock goes up.
 *
 * Pre-orders: when the store setting is on and a product is marked pre-order,
 * it can be sold beyond what is on hand. Stock then goes below zero; -3 means
 * three sold units are waiting for stock. Receiving stock fills those first.
 */
@Injectable()
export class StockService {
  private readonly logger = new Logger(StockService.name);
  private readonly settingsCache = new Map<
    string,
    { at: number; preorders: boolean }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
  ) {}

  // ------------------------------------------------------------ settings

  /** Store-wide pre-order switch (Admin → Settings). Off by default. */
  async preordersEnabled(tenantId: string): Promise<boolean> {
    const hit = this.settingsCache.get(tenantId);
    if (hit && Date.now() - hit.at < SETTINGS_CACHE_MS) return hit.preorders;
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { settings: true },
    });
    const settings = (tenant?.settings ?? {}) as Record<string, unknown>;
    const preorders = settings.preordersEnabled === true;
    if (this.settingsCache.size > 500) this.settingsCache.clear();
    this.settingsCache.set(tenantId, { at: Date.now(), preorders });
    return preorders;
  }

  /** Call after the store settings change. */
  invalidateSettings(tenantId: string) {
    this.settingsCache.delete(tenantId);
  }

  /** A product takes pre-orders only when it is marked AND the store allows it. */
  async isPreorderActive(tenantId: string, productPreorder: boolean) {
    return productPreorder && (await this.preordersEnabled(tenantId));
  }

  // -------------------------------------------------------------- change

  /** Lock the variant, change its stock and record the movement. */
  async change(
    tx: Tx,
    c: StockChange,
    effects?: StockEffects,
  ): Promise<{ before: number; after: number }> {
    const rows = await tx.$queryRaw<Array<{ stock: number }>>`
      SELECT "stock" FROM "product_variants" WHERE "id" = ${c.variantId} FOR UPDATE
    `;
    if (!rows.length) throw new NotFoundException('Product variant');
    const before = Number(rows[0].stock);
    const after = c.setTo !== undefined ? c.setTo : before + (c.delta ?? 0);
    const delta = after - before;

    if (c.requireAvailable && delta < 0 && Math.max(0, before) < -delta) {
      throw new BadRequestException(
        c.unavailableMessage ?? 'Not enough stock for this item.',
      );
    }
    if (delta === 0) return { before, after };

    await tx.productVariant.update({
      where: { id: c.variantId },
      data: { stock: after, version: { increment: 1 } },
    });
    await tx.stockMovement.create({
      data: {
        tenantId: c.tenantId,
        variantId: c.variantId,
        change: delta,
        stockBefore: before,
        stockAfter: after,
        reason: c.reason,
        ref: c.ref ?? null,
        note: c.note ?? null,
        by: c.by ?? null,
      },
    });

    if (delta > 0) {
      await this.allocate(tx, c.variantId, after, effects);
      if (after > 0 && before <= 0)
        effects?.availableVariantIds.add(c.variantId);
    }
    return { before, after };
  }

  /**
   * Units of this variant owed to open pre-orders. Stock below zero means the
   * same thing; this is the per-order breakdown.
   */
  async openBackorders(tx: Tx | PrismaService, variantId: string) {
    const agg = await tx.orderItem.aggregate({
      where: {
        variantId,
        backorderedQty: { gt: 0 },
        order: { status: { notIn: CLOSED_ORDER_STATUSES }, deletedAt: null },
      },
      _sum: { backorderedQty: true },
    });
    return agg._sum.backorderedQty ?? 0;
  }

  /**
   * After stock went up: release waiting pre-order units, oldest order first,
   * until only max(0, -stock) units remain waiting.
   */
  private async allocate(
    tx: Tx,
    variantId: string,
    stock: number,
    effects?: StockEffects,
  ) {
    const stillOwed = Math.max(0, -stock);
    const waiting = await tx.orderItem.findMany({
      where: {
        variantId,
        backorderedQty: { gt: 0 },
        order: { status: { notIn: CLOSED_ORDER_STATUSES }, deletedAt: null },
      },
      select: {
        id: true,
        orderId: true,
        backorderedQty: true,
        order: { select: { createdAt: true } },
      },
    });
    if (!waiting.length) return;
    waiting.sort(
      (a, b) =>
        a.order.createdAt.getTime() - b.order.createdAt.getTime() ||
        a.id.localeCompare(b.id),
    );

    let release =
      waiting.reduce((sum, w) => sum + w.backorderedQty, 0) - stillOwed;
    const touchedOrders = new Set<string>();
    for (const item of waiting) {
      if (release <= 0) break;
      const take = Math.min(item.backorderedQty, release);
      release -= take;
      await tx.orderItem.update({
        where: { id: item.id },
        data: { backorderedQty: item.backorderedQty - take },
      });
      if (take === item.backorderedQty) touchedOrders.add(item.orderId);
    }

    for (const orderId of touchedOrders) {
      const left = await tx.orderItem.count({
        where: { orderId, backorderedQty: { gt: 0 } },
      });
      if (left === 0) effects?.readyOrderIds.add(orderId);
    }
  }

  // ------------------------------------------------------------- restock

  /**
   * Put units of an order back into stock. Each item can be restocked at most
   * its sold quantity in total, so cancel + refund (or return + refund) never
   * count the same unit twice. `quantities` limits the units per order item;
   * leave it out to restock everything not yet restocked.
   * Returns the number of units restored.
   */
  async restockOrder(
    tx: Tx,
    order: RestockableOrder,
    opts: {
      reason: StockMovementReason;
      by: string;
      note: string;
      ref?: string;
      quantities?: Map<string, number>;
    },
    effects?: StockEffects,
  ): Promise<number> {
    let restored = 0;
    for (const item of order.items) {
      const remaining = item.qty - item.restockedQty;
      const wanted = opts.quantities
        ? Math.min(opts.quantities.get(item.id) ?? 0, remaining)
        : remaining;
      if (wanted <= 0) continue;

      // Waiting pre-order units were never handed over: they just stop waiting
      const fromBackorder = Math.min(item.backorderedQty, wanted);
      await tx.orderItem.update({
        where: { id: item.id },
        data: {
          restockedQty: { increment: wanted },
          backorderedQty: item.backorderedQty - fromBackorder,
        },
      });
      item.restockedQty += wanted;
      item.backorderedQty -= fromBackorder;

      // Units given back are no longer sold ("Popular" sorting stays honest)
      if (item.productId) {
        await tx.$executeRaw`
          UPDATE "products" SET "sold" = GREATEST("sold" - ${wanted}, 0)
          WHERE "id" = ${item.productId}
        `;
      }

      if (!item.variantId) continue;
      const variant = await tx.productVariant.findUnique({
        where: { id: item.variantId },
        select: { id: true },
      });
      if (!variant) continue;

      await this.change(
        tx,
        {
          tenantId: order.tenantId,
          variantId: item.variantId,
          delta: wanted,
          reason: opts.reason,
          ref: opts.ref ?? order.number,
          note: opts.note,
          by: opts.by,
        },
        effects,
      );
      restored += wanted;
    }
    return restored;
  }

  // -------------------------------------------------------------- effects

  /** Send the notifications collected during a committed transaction. */
  async flush(effects: StockEffects) {
    try {
      for (const orderId of effects.readyOrderIds) {
        await this.notifyPreorderReady(orderId);
      }
      for (const variantId of effects.availableVariantIds) {
        await this.notifyBackInStock(variantId);
      }
    } catch (err) {
      this.logger.error('Failed to send stock notifications', err);
    }
  }

  /** Fire-and-forget variant of flush for request handlers. */
  flushLater(effects: StockEffects) {
    if (!effects.readyOrderIds.size && !effects.availableVariantIds.size)
      return;
    void this.flush(effects);
  }

  private async notifyPreorderReady(orderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        items: { select: { title: true, qty: true } },
        customer: { select: { userId: true } },
        tenant: { select: { name: true } },
      },
    });
    if (!order || CLOSED_ORDER_STATUSES.includes(order.status)) return;

    await this.prisma.orderTimeline.create({
      data: {
        orderId: order.id,
        label: 'Pre-order items are in stock — ready to ship',
        by: 'System',
      },
    });

    const vars = {
      customer_name: order.customerName || 'Customer',
      order_number: order.number,
      store_name: order.tenant?.name || 'Store',
      items_summary: order.items.map((i) => `${i.title} × ${i.qty}`).join(', '),
    };
    await this.notifications.sendFromTemplate({
      tenantId: order.tenantId,
      key: 'PREORDER_READY',
      userId: order.customer?.userId ?? undefined,
      emailTo: order.email ?? undefined,
      type: 'ORDER',
      link: `/account/orders/${order.number}`,
      vars,
    });

    const owners = await this.prisma.tenantMember.findMany({
      where: { tenantId: order.tenantId, isOwner: true },
      select: { userId: true },
    });
    for (const owner of owners) {
      await this.notifications.send({
        tenantId: order.tenantId,
        userId: owner.userId,
        title: `Pre-order ${order.number} ready to ship`,
        message: `All pre-order items of ${order.number} are now in stock.`,
        type: 'ORDER',
        link: `/admin/orders`,
      });
    }
  }

  private async notifyBackInStock(variantId: string) {
    const variant = await this.prisma.productVariant.findUnique({
      where: { id: variantId },
      select: {
        stock: true,
        color: true,
        size: true,
        product: {
          select: {
            id: true,
            tenantId: true,
            title: true,
            slug: true,
            status: true,
            deletedAt: true,
            tenant: { select: { name: true } },
          },
        },
      },
    });
    if (
      !variant ||
      variant.stock <= 0 ||
      variant.product.deletedAt ||
      variant.product.status !== 'PUBLISHED'
    ) {
      return;
    }

    const same = (a?: string | null, b?: string | null) =>
      !a || (b ?? '').trim().toLowerCase() === a.trim().toLowerCase();
    const alerts = await this.prisma.productAlert.findMany({
      where: {
        tenantId: variant.product.tenantId,
        productId: variant.product.id,
        type: 'stock',
        notifiedAt: null,
        email: { not: null },
      },
      take: 500,
    });

    for (const alert of alerts) {
      if (
        !same(alert.color, variant.color) ||
        !same(alert.size, variant.size)
      ) {
        continue;
      }
      await this.notifications.sendFromTemplate({
        tenantId: variant.product.tenantId,
        key: 'BACK_IN_STOCK',
        emailTo: alert.email!,
        type: 'SYSTEM',
        link: `/products/${variant.product.slug}`,
        vars: {
          product_title: variant.product.title,
          variant_name: [variant.color, variant.size]
            .filter(Boolean)
            .join(' / '),
          store_name: variant.product.tenant?.name || 'Store',
          product_link: `/products/${variant.product.slug}`,
        },
      });
      await this.prisma.productAlert.update({
        where: { id: alert.id },
        data: { notifiedAt: new Date() },
      });
    }
  }
}
