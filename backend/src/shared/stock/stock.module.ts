import { Global, Module } from '@nestjs/common';
import { StockService } from './stock.service';

/** Central stock changes, pre-order allocation and stock notifications. */
@Global()
@Module({
  providers: [StockService],
  exports: [StockService],
})
export class StockModule {}
