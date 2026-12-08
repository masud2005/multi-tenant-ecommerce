import { Module } from '@nestjs/common';
import { ProductController } from './product.controller';
import { ProductService } from './product.service';
import { PrismaModule } from '../../../prisma/prisma.module';
import { ProductListingQuery } from './product-listing.query';
import { ProductSearchSuggestion } from './product-search-suggestion';

@Module({
  imports: [PrismaModule],
  controllers: [ProductController],
  providers: [ProductService, ProductListingQuery, ProductSearchSuggestion],
  exports: [ProductService],
})
export class ProductModule {}
