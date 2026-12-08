import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { StoreDomainGuard } from './common/guards/store-domain.guard';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerConfigModule } from './shared/throttler/throttler.module';
import { ModulesModule } from './modules/modules.module';
import { validate } from './config/env.validation';
import {
  appConfig,
  databaseConfig,
  redisConfig,
  jwtConfig,
  mailConfig,
  cloudinaryConfig,
} from './config';
import { RedisModule } from './shared/redis/redis.module';
import { StorageModule } from './shared/storage/storage.module';
import { StockModule } from './shared/stock/stock.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate,
      load: [
        appConfig,
        databaseConfig,
        redisConfig,
        jwtConfig,
        mailConfig,
        cloudinaryConfig,
      ],
    }),
    EventEmitterModule.forRoot(),
    ThrottlerConfigModule,
    PrismaModule,
    RedisModule,
    StorageModule,
    StockModule,
    ModulesModule,
  ],
  controllers: [AppController],
  providers: [AppService, { provide: APP_GUARD, useClass: StoreDomainGuard }],
})
export class AppModule {}
