import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import type { StoreRequest } from '../guards/store-domain.guard';
import { RedisService } from '../../shared/redis/redis.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      passReqToCallback: true,
      secretOrKey: configService.get<string>('jwt.accessSecret') as string,
    });
  }

  async validate(
    request: StoreRequest,
    payload: {
      sub: string;
      tenantId?: string;
      sid?: string;
      iat?: number;
    },
  ) {
    const logoutTime = await this.redisService.get(
      `user_logout:${payload.sub}`,
    );
    if (
      logoutTime &&
      typeof payload.iat === 'number' &&
      payload.iat * 1000 < parseInt(logoutTime, 10)
    ) {
      throw new UnauthorizedException('Token has been revoked');
    }

    if (payload.sid) {
      const revoked = await this.redisService.get(
        `session_revoked:${payload.sid}`,
      );
      if (revoked) {
        throw new UnauthorizedException('Session has been revoked');
      }
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: {
        tenantMemberships: {
          select: {
            tenantId: true,
            deletedAt: true,
            status: true,
            isOwner: true,
            roleId: true,
            role: true,
          },
        },
      },
    });
    if (!user) {
      throw new UnauthorizedException();
    }
    const activeMemberships = user.tenantMemberships.filter(
      (membership) => membership.status === 'active' && !membership.deletedAt,
    );
    let tenantId: string | undefined =
      payload.tenantId || activeMemberships[0]?.tenantId;
    if (!tenantId && user.role === 'CUSTOMER') {
      // A customer token without a tenant is only usable when the customer
      // belongs to exactly one store; never guess between stores.
      const profiles = await this.prisma.customerProfile.findMany({
        where: { userId: user.id, deletedAt: null },
        select: { tenantId: true },
        take: 2,
      });
      if (profiles.length === 1) tenantId = profiles[0].tenantId;
    }
    if (!tenantId && user.role === 'OWNER') {
      // Platform owner without an explicit store: use the primary store.
      const defaultTenant = await this.prisma.tenant.findFirst({
        where: { deletedAt: null },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      tenantId = defaultTenant?.id;
    }

    if (request.storeTenantId) {
      if (request.storeTenantId !== tenantId) {
        throw new UnauthorizedException(
          'Session does not belong to this store',
        );
      }
      if (
        user.role !== 'CUSTOMER' &&
        !user.tenantMemberships.some(
          (membership) =>
            membership.tenantId === request.storeTenantId &&
            membership.status === 'active' &&
            !membership.deletedAt,
        )
      ) {
        throw new UnauthorizedException('Store membership is inactive');
      }
    }
    if (tenantId) request.headers['x-tenant-id'] = tenantId;
    else delete request.headers['x-tenant-id'];

    return {
      ...user,
      tenantId,
      sid: payload.sid || null,
    };
  }
}
