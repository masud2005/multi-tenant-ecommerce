import assert from 'node:assert/strict';
import { OrderService } from '../src/modules/customer/order/order.service';
import { PaymentMethod } from '../prisma/generated/client';
import type { CreateOrderDto } from '../src/modules/customer/order/dto/create-order.dto';

const resolved = <T>(value: T): Promise<T> => Promise.resolve(value);

describe('Checkout integrity', () => {
  const dto = {
    customerName: 'Buyer',
    phone: '01700000000',
    paymentMethod: PaymentMethod.COD,
    shippingAddress: { district: 'Dhaka' },
    shippingMethod: 'Delivery',
    items: [{ productId: 'product', variantId: 'variant', price: 1, qty: 1 }],
    total: 170,
  } as CreateOrderDto;

  const guestSession = 'e5a51f89-e82f-4ab7-b347-aeecedbfda44';
  function setup(stockUpdates = 1) {
    const created: Record<string, unknown>[] = [];
    const tx = {
      $queryRaw: () => resolved([]),
      order: {
        count: () => resolved(0),
        create: ({ data }: { data: Record<string, unknown> }) => {
          created.push(data);
          return resolved({ ...data, items: [], id: 'order' });
        },
      },
      productVariant: {
        findMany: () =>
          resolved([
            {
              id: 'variant',
              productId: 'product',
              reserved: 0,
              price: 100,
              product: { title: 'Published item', images: [] },
            },
          ]),
        updateMany: () => resolved({ count: stockUpdates }),
      },
    };
    const prisma = {
      tenant: {
        findUnique: () => resolved({ settings: { guestCheckout: true } }),
      },
      $transaction: (run: (value: typeof tx) => unknown) =>
        Promise.resolve(run(tx)),
    };
    return {
      service: new OrderService(prisma as never, {} as never, {} as never),
      created,
    };
  }

  it('rejects stale totals before creating an order', async () => {
    const { service, created } = setup();
    await assert.rejects(
      service.createOrder('store', null, { ...dto, total: 1 }, guestSession),
      /total changed/,
    );
    assert.equal(created.length, 0);
  });

  it('rejects a variant associated with a different product', async () => {
    const { service } = setup();
    await assert.rejects(
      service.createOrder(
        'store',
        null,
        {
          ...dto,
          items: [{ ...dto.items[0], productId: 'other' }],
        },
        guestSession,
      ),
      /Invalid item/,
    );
  });

  it('aborts the transaction when inventory cannot be decremented', async () => {
    const { service, created } = setup(0);
    await assert.rejects(
      service.createOrder('store', null, dto, guestSession),
      /stock changed/,
    );
    assert.equal(created[0].subtotal, 100);
    assert.equal(created[0].shipping, 70);
    assert.equal(created[0].total, 170);
  });
});
