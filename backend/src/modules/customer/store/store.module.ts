import { Module } from '@nestjs/common';
import { ProductModule } from '../../owner/product/product.module';
import { CategoryModule } from '../../owner/category/category.module';
import { CollectionModule } from '../../owner/collection/collection.module';
import { CatalogController } from './catalog.controller';
import { StoreController } from './store.controller';
import { StoreService } from './store.service';
import { PrismaModule } from '../../../prisma/prisma.module';

@Module({
  imports: [PrismaModule, ProductModule, CategoryModule, CollectionModule],
  controllers: [StoreController, CatalogController],
  providers: [StoreService],
  exports: [StoreService],
})
export class StoreModule {}
