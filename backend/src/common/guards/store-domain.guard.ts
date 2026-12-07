import {
  CanActivate,
  ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { PrismaService } from '../../prisma/prisma.service';

export type StoreRequest = Request & { storeTenantId?: string };

@Injectable()
export class StoreDomainGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<StoreRequest>();
    const isPublicStoreRoute =
      request.path.startsWith('/api/v1/customer/') ||
      /^\/api\/v1\/cart(?:\/|$)/.test(request.path) ||
      request.path === '/api/v1/discounts/apply' ||
      request.path === '/api/v1/owner/theme/live';
    const authority = request.get('x-store-domain');
    if (!authority) {
      if (isPublicStoreRoute)
        throw new NotFoundException('Store domain not found');
      return true;
    }

    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Cache-Control', 'no-store');
    const host = authority
      .trim()
      .toLowerCase()
      .replace(/:\d+$/, '')
      .replace(/\.$/, '');
    if (!/^[a-z0-9.-]{1,253}$/.test(host))
      throw new NotFoundException('Store domain not found');

    const tenants = await this.prisma.tenant.findMany({
      where: {
        deletedAt: null,
        status: 'ACTIVE',
        OR: [
          { domain: { equals: host, mode: 'insensitive' } },
          { customDomain: { equals: host, mode: 'insensitive' } },
          {
            domains: {
              some: {
                host: { equals: host, mode: 'insensitive' },
                status: 'connected',
              },
            },
          },
        ],
      },
      select: { id: true, planState: true, modules: true },
      take: 2,
    });
    let tenant = tenants.length === 1 ? tenants[0] : undefined;
    if (
      tenants.length === 0 &&
      process.env.NODE_ENV === 'development' &&
      (host === 'localhost' || host === '127.0.0.1')
    ) {
      tenant =
        (await this.prisma.tenant.findFirst({
          where: {
            slug: process.env.DEV_STORE_SLUG?.trim() || 'tanti',
            deletedAt: null,
            status: 'ACTIVE',
          },
          select: { id: true, planState: true, modules: true },
        })) ?? undefined;
    }
    if (!tenant) throw new NotFoundException('Store domain not found');

    const modules = tenant.modules;
    if (
      isPublicStoreRoute &&
      (tenant.planState === 'suspended' ||
        (modules &&
          typeof modules === 'object' &&
          !Array.isArray(modules) &&
          modules.ecommerce === false))
    ) {
      throw new NotFoundException('Store unavailable');
    }
    request.storeTenantId = tenant.id;
    if (isPublicStoreRoute) {
      request.headers['x-tenant-id'] = request.storeTenantId;
    }
    return true;
  }
}
