import { Module } from '@nestjs/common';
import { DiscountModule } from '../../owner/discount/discount.module';
import { OrderController } from './order.controller';
import { OrderService } from './order.service';
import { PrismaModule } from '../../../prisma/prisma.module';

@Module({
  imports: [PrismaModule, DiscountModule],
  controllers: [OrderController],
  providers: [OrderService],
  exports: [OrderService],
})
export class OrderModule {}
