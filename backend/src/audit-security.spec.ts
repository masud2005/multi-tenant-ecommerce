import 'reflect-metadata';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CustomerController } from './modules/owner/customer/customer.controller';
import { CustomerService } from './modules/owner/customer/customer.service';
import { ChatService } from './modules/chat/chat.service';
import { OrderService } from './modules/customer/order/order.service';
import { ThemeController } from './modules/owner/theme/controllers/theme.controller';
import { ThemeService } from './modules/owner/theme/services/theme.service';
import { StoreService } from './modules/customer/store/store.service';
import { CollectionService } from './modules/owner/collection/collection.service';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { TenantRbacGuard } from './common/guards/tenant-rbac.guard';
import { RBAC_OVERRIDE_KEY } from './common/decorators/rbac.decorator';
import { ConflictException } from './common/exceptions/business.exception';
import { PaymentMethod } from '../prisma/generated/client';

const resolved = <T>(value: T): Promise<T> => Promise.resolve(value);

void describe('Security & Storefront Audit Verification', () => {
  void describe('Admin Customers API', () => {
    void it('attaches JwtAuthGuard and TenantRbacGuard on CustomerController', () => {
      const guards = Reflect.getMetadata(
        GUARDS_METADATA,
        CustomerController,
      ) as unknown[];
      assert.ok(guards.includes(JwtAuthGuard));
      assert.ok(guards.includes(TenantRbacGuard));
    });

    void it('rejects requests without tenantId instead of falling back to oldest tenant', async () => {
      let tenantLookupCalled = false;
      const prisma = {
        tenant: {
          findFirst: () => {
            tenantLookupCalled = true;
            return resolved({ id: 'old-tenant' });
          },
        },
        customerProfile: { findMany: () => resolved([]) },
      };
      const service = new CustomerService(prisma as never);
      await assert.rejects(
        () => service.findAll({}, undefined),
        ConflictException,
      );
      assert.equal(tenantLookupCalled, false);
    });
  });

  void describe('Chat isolation & verified socket identity', () => {
    void it('blocks chat history when tenantId is missing or conversation belongs to another tenant', async () => {
      let lastWhere: Record<string, unknown> | undefined;
      const prisma = {
        conversation: {
          findFirst: (args: { where: Record<string, unknown> }) => {
            lastWhere = args.where;
            return resolved(null);
          },
        },
      };
      const service = new ChatService(
        prisma as never,
        {} as never,
        {} as never,
      );

      await assert.rejects(
        () => service.getChatHistory('conv-1', 'OWNER', undefined),
        NotFoundException,
      );

      await assert.rejects(
        () => service.getChatHistory('conv-1', 'OWNER', 'tenant-b'),
        NotFoundException,
      );
      assert.equal(lastWhere?.id, 'conv-1');
      assert.equal(lastWhere?.tenantId, 'tenant-b');
    });

    void it('resolves socket identity from verified DB membership and rejects inactive/unrelated users', async () => {
      let memberRecord: {
        isOwner: boolean;
        status: string;
        deletedAt: Date | null;
      } | null = null;
      const prisma = {
        user: {
          findUnique: () =>
            resolved({
              id: 'u-1',
              role: 'STAFF',
              status: 'ACTIVE',
              name: 'Staff',
              email: 'staff@store.test',
            }),
        },
        tenantMember: {
          findUnique: () => resolved(memberRecord),
        },
      };
      const service = new ChatService(
        prisma as never,
        {} as never,
        {} as never,
      );
      assert.equal(
        await service.resolveSocketIdentity('u-1', 'tenant-other'),
        null,
      );

      memberRecord = { isOwner: false, status: 'active', deletedAt: null };
      assert.deepEqual(await service.resolveSocketIdentity('u-1', 'tenant-a'), {
        role: 'STAFF',
        name: 'Staff',
        email: 'staff@store.test',
      });
    });
  });

  void describe('Guest order privacy', () => {
    void it('blocks unauthenticated or non-owner access to order details', async () => {
      const prisma = {
        order: {
          findUnique: () =>
            resolved({
              id: 'ord-1',
              number: 'OR-10501',
              tenantId: 'tenant-a',
              customerId: 'cust-1',
              deletedAt: null,
            }),
        },
        customerProfile: {
          findFirst: () => resolved({ id: 'cust-2' }),
        },
      };
      const service = new OrderService(
        prisma as never,
        {} as never,
        {} as never,
      );

      await assert.rejects(
        () => service.getOrderByNumber('OR-10501', 'tenant-a', undefined),
        NotFoundException,
      );

      await assert.rejects(
        () => service.getOrderByNumber('OR-10501', 'tenant-a', 'user-2'),
        NotFoundException,
      );
    });

    void it('returns only minimal status from guest track endpoint when phone matches', async () => {
      const prisma = {
        order: {
          findFirst: () =>
            resolved({
              number: 'OR-10501',
              status: 'CONFIRMED',
              phone: '01712345678',
            }),
        },
      };
      const service = new OrderService(
        prisma as never,
        {} as never,
        {} as never,
      );

      const res = await service.track('or-10501', '+8801712345678', 'tenant-a');
      assert.deepEqual(res.data, { number: 'OR-10501', status: 'confirmed' });

      await assert.rejects(
        () => service.track('OR-10501', '01900000000', 'tenant-a'),
        NotFoundException,
      );
    });
  });

  void describe('Checkout pricing & stock validation', () => {
    const baseDto = {
      customerName: 'Test Buyer',
      phone: '01712345678',
      email: 'buyer@test.com',
      shippingMethod: 'Inside Dhaka Delivery',
      shippingCost: 70,
      subtotal: 1000,
      discount: 0,
      total: 1070,
      paymentMethod: PaymentMethod.COD,
      shippingAddress: {
        name: 'Test Buyer',
        phone: '01712345678',
        line1: 'House 1',
        area: 'Dhanmondi',
        district: 'Dhaka',
      },
      items: [
        {
          productId: 'prod-1',
          variantId: 'var-1',
          title: 'Item',
          sku: 'SKU-1',
          price: 1000,
          qty: 2,
        },
      ],
    };

    void it('rejects tampered client totals using server-side variant prices', async () => {
      let orderCreated = false;
      const tx = {
        $queryRaw: () => resolved([]),
        order: {
          count: () => resolved(1),
          create: () => {
            orderCreated = true;
            return resolved({});
          },
        },
        productVariant: {
          findMany: () =>
            resolved([
              {
                id: 'var-1',
                productId: 'prod-1',
                color: 'Red',
                size: 'M',
                sku: 'SKU-1',
                price: 1500,
                salePrice: null,
                stock: 10,
                reserved: 0,
                product: {
                  title: 'Kurta',
                  images: [{ url: 'https://img/1.jpg' }],
                },
              },
            ]),
          updateMany: () => resolved({ count: 1 }),
        },
      };
      const prisma = {
        customerProfile: { findFirst: () => resolved({ id: 'cust-1' }) },
        tenant: {
          findUnique: () =>
            resolved({
              settings: {
                shipping: { insideDhaka: 70, freeDeliveryThreshold: 5000 },
              },
            }),
        },
        $transaction: (cb: (t: typeof tx) => unknown) =>
          Promise.resolve(cb(tx)),
      };

      const service = new OrderService(
        prisma as never,
        {} as never,
        {} as never,
      );
      await assert.rejects(
        () =>
          service.createOrder('tenant-a', 'user-1', { ...baseDto, total: 100 }),
        BadRequestException,
      );
      assert.equal(orderCreated, false);
    });

    void it('aborts transaction when atomic stock decrement updates 0 rows', async () => {
      const tx = {
        $queryRaw: () => resolved([]),
        order: {
          count: () => resolved(1),
          create: () =>
            resolved({
              id: 'ord-1',
              number: 'OR-10501',
              total: 3070,
              items: [],
            }),
        },
        productVariant: {
          findMany: () =>
            resolved([
              {
                id: 'var-1',
                productId: 'prod-1',
                color: 'Red',
                size: 'M',
                sku: 'SKU-1',
                price: 1500,
                salePrice: null,
                stock: 2,
                reserved: 0,
                product: {
                  title: 'Kurta',
                  images: [{ url: 'https://img/1.jpg' }],
                },
              },
            ]),
          updateMany: () => resolved({ count: 0 }),
        },
      };
      const prisma = {
        customerProfile: { findFirst: () => resolved({ id: 'cust-1' }) },
        tenant: {
          findUnique: () =>
            resolved({
              settings: {
                shipping: { insideDhaka: 70, freeDeliveryThreshold: 5000 },
              },
            }),
        },
        $transaction: (cb: (t: typeof tx) => unknown) =>
          Promise.resolve(cb(tx)),
      };

      const service = new OrderService(
        prisma as never,
        {} as never,
        {} as never,
      );
      await assert.rejects(
        () =>
          service.createOrder('tenant-a', 'user-1', {
            ...baseDto,
            subtotal: 3000,
            total: 3070,
          }),
        /Item stock changed\. Refresh your cart\./,
      );
    });
  });

  void describe('Theme permissions & draft isolation', () => {
    void it('enforces theme update RBAC permission on write routes', () => {
      const methods = [
        'update',
        'create',
        'publish',
        'restoreVersion',
        'updateLanding',
      ] as const;
      for (const method of methods) {
        const meta: unknown = Reflect.getMetadata(
          RBAC_OVERRIDE_KEY,
          ThemeController.prototype[method],
        );
        assert.deepEqual(meta, { module: 'theme', action: 'update' });
      }
    });

    void it('snapshots live baseline before first draft update so live storefront is unaffected', async () => {
      let createdVersion: Record<string, unknown> | undefined;
      const prisma = {
        tenantTheme: {
          findFirst: () => resolved({ id: 'theme-1', tenantId: 'tenant-a' }),
          findUnique: () =>
            resolved({
              id: 'theme-1',
              isLive: true,
              primaryColor: '#111111',
              secondaryColor: '#222222',
              accentColor: '#333333',
              canvasColor: '#FFFFFF',
              surfaceColor: '#F5F5F5',
              inkColor: '#000000',
              fontHeading: 'Fraunces',
              fontBody: 'Inter',
              borderRadius: '0.5rem',
              cardStyle: 'portrait',
              themeStyle: 'solid',
              customCss: null,
              sections: [],
              _count: { versions: 0 },
            }),
          update: () =>
            resolved({
              id: 'theme-1',
              primaryColor: '#FF0000',
              sections: [],
            }),
        },
        themeVersion: {
          create: (args: { data: Record<string, unknown> }) => {
            createdVersion = args.data;
            return resolved({ id: 'ver-1' });
          },
        },
      };
      const service = new ThemeService(prisma as never);
      await service.update('theme-1', { primaryColor: '#FF0000' }, 'tenant-a');
      assert.equal(createdVersion?.themeId, 'theme-1');
      assert.equal(createdVersion?.version, 'v1.0');
    });
  });

  void describe('Storefront engagement & collection isolation', () => {
    void it('saves newsletter subscriptions to customerProfile with marketingConsent', async () => {
      let createdProfile: Record<string, unknown> | undefined;
      const prisma = {
        customerProfile: {
          findUnique: () => resolved(null),
          create: (args: { data: Record<string, unknown> }) => {
            createdProfile = args.data;
            return resolved({ id: 'cp-1' });
          },
        },
      };
      const service = new StoreService(prisma as never);
      const res = await service.subscribeNewsletter('tenant-a', {
        email: 'reader@example.com',
      });
      assert.deepEqual(res.data, { subscribed: true });
      assert.equal(createdProfile?.tenantId, 'tenant-a');
      assert.equal(createdProfile?.email, 'reader@example.com');
      assert.equal(createdProfile?.marketingConsent, true);
      assert.deepEqual(createdProfile?.tags, ['newsletter']);
    });

    void it('validates published product and persists stock/price alerts as support tickets', async () => {
      let ticketCreated = false;
      const prisma = {
        product: {
          findFirst: () =>
            resolved({
              id: 'p-1',
              title: 'Silk Saree',
              slug: 'silk-saree',
            }),
        },
        customerProfile: {
          findFirst: () => resolved(null),
        },
        supportTicket: {
          create: () => {
            ticketCreated = true;
            return resolved({ id: 't-1', status: 'open' });
          },
        },
      };
      const service = new StoreService(prisma as never);
      const res = await service.createProductAlert('tenant-a', {
        productId: 'p-1',
        type: 'stock',
        contact: '01712345678',
        color: 'Ivory',
        size: 'M',
      });
      assert.deepEqual(res.data, { id: 't-1', type: 'stock' });
      assert.equal(ticketCreated, true);
    });

    void it('rejects collection lookup without tenantId', async () => {
      let tenantLookupCalled = false;
      const prisma = {
        tenant: {
          findFirst: () => {
            tenantLookupCalled = true;
            return resolved({ id: 'old-tenant' });
          },
        },
        collection: { findFirst: () => resolved(null) },
      };
      const service = new CollectionService(prisma as never, {} as never);
      await assert.rejects(() => service.findOne('summer', undefined, true));
      assert.equal(tenantLookupCalled, false);
    });
  });
});
