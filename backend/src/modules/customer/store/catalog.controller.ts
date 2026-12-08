import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  Query,
  Req,
} from '@nestjs/common';
import type { StoreRequest } from '../../../common/guards/store-domain.guard';
import { PrismaService } from '../../../prisma/prisma.service';
import { ResponseHelper } from '../../../common/helpers/response.helper';
import { QueryProductDto } from '../../owner/product/dto/query-product.dto';
import { ProductService } from '../../owner/product/product.service';
import { CategoryService } from '../../owner/category/category.service';
import { CollectionService } from '../../owner/collection/collection.service';

@Controller('customer/catalog')
export class CatalogController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly products: ProductService,
    private readonly categories: CategoryService,
    private readonly collections: CollectionService,
  ) {}

  private tenant(request: StoreRequest) {
    if (!request.storeTenantId)
      throw new NotFoundException('Store domain not found');
    return request.storeTenantId;
  }

  @Get('products')
  @Header('Cache-Control', 'no-store')
  listProducts(@Req() request: StoreRequest, @Query() query: QueryProductDto) {
    return this.products.findAll(
      { ...query, limit: Math.min(query.limit || 50, 100) },
      this.tenant(request),
      true,
    );
  }

  // Filter panel counts for the same query params as GET products
  @Get('products/facets')
  @Header('Cache-Control', 'no-store')
  productFacets(@Req() request: StoreRequest, @Query() query: QueryProductDto) {
    return this.products.facets(query, this.tenant(request), true);
  }

  @Get('products/:slug')
  @Header('Cache-Control', 'no-store')
  getProduct(@Param('slug') slug: string, @Req() request: StoreRequest) {
    return this.products.findOne(slug, this.tenant(request), true);
  }

  @Get('categories')
  @Header('Cache-Control', 'no-store')
  listCategories(@Req() request: StoreRequest) {
    return this.categories.findAll(this.tenant(request), true);
  }

  @Get('categories/:slug')
  @Header('Cache-Control', 'no-store')
  getCategory(@Param('slug') slug: string, @Req() request: StoreRequest) {
    return this.categories.findOne(slug, this.tenant(request), true);
  }

  @Get('collections')
  @Header('Cache-Control', 'no-store')
  listCollections(@Req() request: StoreRequest) {
    return this.collections.findAll(this.tenant(request), true);
  }

  @Get('collections/:slug')
  @Header('Cache-Control', 'no-store')
  getCollection(@Param('slug') slug: string, @Req() request: StoreRequest) {
    return this.collections.findOne(slug, this.tenant(request), true);
  }

  @Get('brands/:slug')
  @Header('Cache-Control', 'no-store')
  async getBrand(@Param('slug') slug: string, @Req() request: StoreRequest) {
    const brand = await this.prisma.brand.findFirst({
      where: {
        tenantId: this.tenant(request),
        deletedAt: null,
        isActive: true,
        OR: [{ id: slug }, { slug }],
      },
      select: {
        id: true,
        name: true,
        slug: true,
        logo: true,
        description: true,
        isActive: true,
      },
    });
    if (!brand) throw new NotFoundException('Brand not found');
    return ResponseHelper.success(brand);
  }
}
