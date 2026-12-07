import assert from 'node:assert/strict';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { StoreDomainGuard } from '../src/common/guards/store-domain.guard';
import { CatalogController } from '../src/modules/customer/store/catalog.controller';
import { StoreController } from '../src/modules/customer/store/store.controller';
import { JwtStrategy } from '../src/common/strategies/jwt.strategy';
import { ThemeController } from '../src/modules/owner/theme/controllers/theme.controller';
import { ThemeService } from '../src/modules/owner/theme/services/theme.service';
import { RedisService } from '../src/shared/redis/redis.service';
import { StoreService } from '../src/modules/customer/store/store.service';
import { CategoryService } from '../src/modules/owner/category/category.service';
import { CollectionService } from '../src/modules/owner/collection/collection.service';
import { ProductService } from '../src/modules/owner/product/product.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { StorageService } from '../src/shared/storage/storage.service';

describe('Domain-scoped storefront', () => {
  let app: INestApplication<App>;
  const jwtSecret = 'store-domain-test-secret';
  const ownerToken = new JwtService({ secret: jwtSecret }).sign({
    sub: 'owner-a',
    tenantId: 'tenant-a',
  });
  const stores = [
    {
      id: 'tenant-a',
      slug: 'a',
      name: 'Store A',
      domain: 'a.shop.test',
      landingConfig: { heroTitle: 'Store A homepage' },
    },
    {
      id: 'tenant-b',
      slug: 'b',
      name: 'Store B',
      domain: 'b.shop.test',
      landingConfig: { heroTitle: 'Store B homepage' },
    },
  ];
  const products = [
    { id: 'published-a', tenantId: 'tenant-a', status: 'PUBLISHED' },
    { id: 'draft-a', tenantId: 'tenant-a', status: 'DRAFT' },
    { id: 'published-b', tenantId: 'tenant-b', status: 'PUBLISHED' },
  ];
  let productReads = 0;
  const findProducts = ({
    where,
  }: {
    where: { tenantId: string; status: string };
  }) => {
    productReads++;
    return Promise.resolve(
      products.filter(
        (item) =>
          item.tenantId === where.tenantId && item.status === where.status,
      ),
    );
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [StoreController, CatalogController, ThemeController],
      providers: [
        { provide: APP_GUARD, useClass: StoreDomainGuard },
        StoreService,
        ThemeService,
        JwtStrategy,
        { provide: ConfigService, useValue: { get: () => jwtSecret } },
        {
          provide: RedisService,
          useValue: { get: () => Promise.resolve(null) },
        },
        ProductService,
        CategoryService,
        CollectionService,
        { provide: StorageService, useValue: {} },
        {
          provide: PrismaService,
          useValue: {
            user: {
              findUnique: () =>
                Promise.resolve({
                  id: 'owner-a',
                  role: 'OWNER',
                  tenantMemberships: [
                    { tenantId: 'tenant-a', status: 'active', deletedAt: null },
                  ],
                }),
            },
            tenant: {
              findMany: ({
                where,
              }: {
                where: { OR: Array<{ domain?: { equals: string } }> };
              }) =>
                Promise.resolve(
                  stores.filter(
                    (store) => store.domain === where.OR[0].domain?.equals,
                  ),
                ),
              findFirst: ({
                where,
              }: {
                where: { id?: string; slug?: string };
              }) =>
                Promise.resolve(
                  stores.find(
                    (store) =>
                      store.id === where.id || store.slug === where.slug,
                  ),
                ),
              update: ({
                where,
                data,
              }: {
                where: { id: string };
                data: { landingConfig: { heroTitle: string } };
              }) => {
                const store = stores.find((entry) => entry.id === where.id);
                assert.ok(store);
                return Promise.resolve(Object.assign(store, data));
              },
            },
            product: { findMany: findProducts },
          },
        },
      ],
    }).compile();
    app = module.createNestApplication<INestApplication<App>>();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('returns distinct published products for each guest host', async () => {
    const server = app.getHttpServer();
    await request(server)
      .get('/api/v1/customer/catalog/products')
      .set('x-store-domain', 'A.SHOP.TEST:443')
      .set('x-tenant-id', 'tenant-b')
      .expect('Cache-Control', 'no-store')
      .expect(200)
      .expect(({ body }) =>
        assert.deepEqual(
          (body as { data: Array<{ id: string }> }).data.map(
            (item: { id: string }) => item.id,
          ),
          ['published-a'],
        ),
      );
    await request(server)
      .get('/api/v1/customer/catalog/products')
      .set('x-store-domain', 'b.shop.test')
      .expect(200)
      .expect(({ body }) =>
        assert.deepEqual(
          (body as { data: Array<{ id: string }> }).data.map(
            (item: { id: string }) => item.id,
          ),
          ['published-b'],
        ),
      );
  });

  it('returns the persisted homepage for the domain regardless of a supplied tenant', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/customer/store-info?slug=a')
      .set('x-store-domain', 'b.shop.test')
      .set('x-tenant-id', 'tenant-a')
      .expect(200)
      .expect(({ body }) => {
        assert.equal((body as { data: { id: string } }).data.id, 'tenant-b');
        assert.equal(
          (body as { data: { landingConfig: { heroTitle: string } } }).data
            .landingConfig.heroTitle,
          'Store B homepage',
        );
      });
  });

  it('publishes to the signed-in tenant and makes the result visible to a guest', async () => {
    const server = app.getHttpServer();
    const path = '/api/v1/owner/theme/landing';
    const config = { heroTitle: 'New homepage' };

    await request(server)
      .patch(path)
      .set('x-store-domain', 'a.shop.test')
      .send({ config })
      .expect(401);
    await request(server)
      .patch(path)
      .set('x-store-domain', 'b.shop.test')
      .auth(ownerToken, { type: 'bearer' })
      .send({ config })
      .expect(401);
    await request(server)
      .patch(path)
      .set('x-store-domain', 'a.shop.test')
      .set('x-tenant-id', 'tenant-b')
      .auth(ownerToken, { type: 'bearer' })
      .send({ config })
      .expect(200);
    await request(server)
      .get('/api/v1/customer/store-info')
      .set('x-store-domain', 'a.shop.test')
      .expect(200)
      .expect(({ body }) =>
        assert.deepEqual(
          (body as { data: { landingConfig: unknown } }).data.landingConfig,
          config,
        ),
      );
    await request(server)
      .get('/api/v1/customer/store-info')
      .set('x-store-domain', 'b.shop.test')
      .expect(200)
      .expect(({ body }) =>
        assert.equal(
          (body as { data: { landingConfig: { heroTitle: string } } }).data
            .landingConfig.heroTitle,
          'Store B homepage',
        ),
      );
  });

  it('resolves the configured tenant on loopback only in development', async () => {
    const oldEnvironment = process.env.NODE_ENV;
    const oldSlug = process.env.DEV_STORE_SLUG;
    try {
      process.env.NODE_ENV = 'development';
      process.env.DEV_STORE_SLUG = 'a';
      const server = request(app.getHttpServer());
      const path = '/api/v1/customer/store-info';
      await server
        .get(path)
        .set('x-store-domain', 'localhost:3000')
        .expect(200)
        .expect(({ body }) =>
          assert.equal((body as { data: { slug: string } }).data.slug, 'a'),
        );
      await server
        .get(path)
        .set('x-store-domain', 'unknown.shop.test')
        .expect(404);
      process.env.NODE_ENV = 'production';
      await server
        .get(path)
        .set('x-store-domain', 'localhost:3000')
        .expect(404);
    } finally {
      if (oldEnvironment === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = oldEnvironment;
      if (oldSlug === undefined) delete process.env.DEV_STORE_SLUG;
      else process.env.DEV_STORE_SLUG = oldSlug;
    }
  });

  it('rejects unregistered and missing domains before querying products', async () => {
    const readsBefore = productReads;
    const server = app.getHttpServer();
    const path = '/api/v1/customer/catalog/products';
    await request(server)
      .get(path)
      .set('x-store-domain', 'unknown.shop.test')
      .expect(404);
    await request(server).get(path).set('x-tenant-id', 'tenant-a').expect(404);
    assert.equal(productReads, readsBefore);
  });
});
