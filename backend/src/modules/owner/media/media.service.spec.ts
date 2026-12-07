import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MediaService } from './media.service';

void describe('MediaService bulk upload', () => {
  void it('uploads valid files and reports invalid files in a mixed batch', async () => {
    const createdAssets: Array<Record<string, unknown>> = [];
    const prisma = {
      tenant: {
        findFirst: () => Promise.resolve({ id: 'tenant-a' }),
        findUnique: () => Promise.resolve({ id: 'tenant-a', slug: 'tanti' }),
      },
      mediaAsset: {
        create: (args: { data: Record<string, unknown> }) => {
          const rec = { id: `m-${createdAssets.length + 1}`, ...args.data };
          createdAssets.push(rec);
          return Promise.resolve(rec);
        },
      },
    };
    const storage = {
      uploadFile: (file: { originalname: string; size: number }) =>
        Promise.resolve({
          url: `https://cdn.test/${file.originalname}`,
          secureUrl: `https://cdn.test/${file.originalname}`,
          bytes: file.size,
          width: 800,
          height: 800,
          format: 'png',
        }),
      deleteFile: () => Promise.resolve(),
    };

    const service = new MediaService(prisma as never, storage as never);
    const res = await service.uploadMediaFilesBulk(
      [
        {
          originalname: 'a.png',
          mimetype: 'image/png',
          size: 120_000,
        } as Express.Multer.File,
        {
          originalname: 'b.webp',
          mimetype: 'image/webp',
          size: 240_000,
        } as Express.Multer.File,
        {
          originalname: 'bad.pdf',
          mimetype: 'application/pdf',
          size: 50_000,
        } as Express.Multer.File,
        {
          originalname: 'huge.jpg',
          mimetype: 'image/jpeg',
          size: 16 * 1024 * 1024,
        } as Express.Multer.File,
      ],
      'tenant-a',
    );

    assert.equal(res.data.uploadedCount, 2);
    assert.equal(res.data.failedCount, 2);
    assert.equal(createdAssets.length, 2);
    assert.deepEqual(res.data.failed.map((f) => f.name).sort(), [
      'bad.pdf',
      'huge.jpg',
    ]);
  });

  void it('rolls back Cloudinary upload if database insert fails', async () => {
    const deletedUrls: string[] = [];
    const prisma = {
      tenant: {
        findFirst: () => Promise.resolve({ id: 'tenant-a' }),
        findUnique: () => Promise.resolve({ id: 'tenant-a', slug: 'tanti' }),
      },
      mediaAsset: {
        create: () => Promise.reject(new Error('DB insert failed')),
      },
    };
    const storage = {
      uploadFile: () =>
        Promise.resolve({
          url: 'https://cdn.test/rollback.png',
          secureUrl: 'https://cdn.test/rollback.png',
          bytes: 100_000,
          width: 500,
          height: 500,
          format: 'png',
        }),
      deleteFile: (url: string) => {
        deletedUrls.push(url);
        return Promise.resolve();
      },
    };

    const service = new MediaService(prisma as never, storage as never);
    await assert.rejects(
      () =>
        service.uploadMediaFilesBulk(
          [
            {
              originalname: 'rollback.png',
              mimetype: 'image/png',
              size: 100_000,
            } as Express.Multer.File,
          ],
          'tenant-a',
        ),
      BadRequestException,
    );
    assert.deepEqual(deletedUrls, ['https://cdn.test/rollback.png']);
  });

  void it('rejects bulk upload when tenant context is missing', async () => {
    const prisma = { tenant: { findFirst: () => Promise.resolve(null) } };
    const service = new MediaService(prisma as never, {} as never);
    await assert.rejects(
      () =>
        service.uploadMediaFilesBulk(
          [
            {
              originalname: 'a.png',
              mimetype: 'image/png',
              size: 10_000,
            } as Express.Multer.File,
          ],
          undefined,
        ),
      NotFoundException,
    );
  });

  void it('deletes from Cloudinary storage before deleting from database', async () => {
    const order: string[] = [];
    const prisma = {
      tenant: { findFirst: () => Promise.resolve({ id: 'tenant-a' }) },
      mediaAsset: {
        findFirst: () =>
          Promise.resolve({
            id: 'm-1',
            name: 'hero.jpg',
            url: 'https://res.cloudinary.com/demo/image/upload/v1/store/tanti/media/hero.jpg',
            usedIn: 0,
          }),
        delete: () => {
          order.push('db');
          return Promise.resolve({ id: 'm-1' });
        },
      },
    };
    const storage = {
      inferResourceType: () => 'image' as const,
      deleteFile: () => {
        order.push('storage');
        return Promise.resolve({
          publicId: 'store/tanti/media/hero',
          result: 'ok',
        });
      },
    };

    const service = new MediaService(prisma as never, storage as never);
    await service.deleteMedia('m-1', 'tenant-a');
    assert.deepEqual(order, ['storage', 'db']);
  });

  void it('aborts database deletion when Cloudinary storage deletion fails', async () => {
    let dbDeleted = false;
    const prisma = {
      tenant: { findFirst: () => Promise.resolve({ id: 'tenant-a' }) },
      mediaAsset: {
        findFirst: () =>
          Promise.resolve({
            id: 'm-1',
            name: 'hero.jpg',
            url: 'https://res.cloudinary.com/demo/image/upload/v1/store/tanti/media/hero.jpg',
            usedIn: 0,
          }),
        delete: () => {
          dbDeleted = true;
          return Promise.resolve({ id: 'm-1' });
        },
      },
    };
    const storage = {
      inferResourceType: () => 'image' as const,
      deleteFile: () => Promise.reject(new Error('Cloudinary error')),
    };

    const service = new MediaService(prisma as never, storage as never);
    await assert.rejects(() => service.deleteMedia('m-1', 'tenant-a'));
    assert.equal(dbDeleted, false);
  });
});
