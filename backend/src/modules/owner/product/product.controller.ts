import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ProductService } from './product.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { QueryProductDto } from './dto/query-product.dto';
import { ReorderDto } from '../../../common/dto/reorder.dto';
import { TenantRbacGuard } from '../../../common/guards/tenant-rbac.guard';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import {
  CurrentUser,
  type AuthUser,
} from '../../../common/decorators/current-user.decorator';
import { UserRole } from '../../../../prisma/generated/client';

@ApiTags('(Owner) Products')
@Controller('owner/products')
export class ProductController {
  constructor(private readonly productService: ProductService) {}

  @Post()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.OWNER)
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FilesInterceptor('images', 10))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Create a new product with images, variants, and collections',
  })
  @ApiResponse({ status: 201, description: 'Product created successfully' })
  @ApiResponse({ status: 400, description: 'Validation failed' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - Owner role required' })
  @ApiResponse({
    status: 404,
    description: 'Tenant, category, subcategory, or brand not found',
  })
  @ApiResponse({
    status: 409,
    description: 'Product slug or duplicate variant conflict',
  })
  async create(
    @Body() dto: CreateProductDto,
    @UploadedFiles() files?: Express.Multer.File[],
    @CurrentUser() user?: AuthUser,
  ) {
    return this.productService.create(dto, files, user?.tenantId);
  }

  @Get()
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Get all products with filters, search, and pagination for owner tenant',
  })
  @ApiResponse({ status: 200, description: 'Products retrieved successfully' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - Owner role required' })
  async findAll(
    @Query() query: QueryProductDto,
    @CurrentUser() user?: AuthUser,
  ) {
    return this.productService.findAll(query, user?.tenantId);
  }

  @Get(':idOrSlug')
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get single product details by ID or Slug' })
  @ApiResponse({
    status: 200,
    description: 'Product details retrieved successfully',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - Owner role required' })
  @ApiResponse({ status: 404, description: 'Product not found' })
  async findOne(
    @Param('idOrSlug') idOrSlug: string,
    @CurrentUser() user?: AuthUser,
  ) {
    return this.productService.findOne(idOrSlug, user?.tenantId);
  }

  // Must be declared before ':idOrSlug' so "reorder" is not taken as a slug
  @Patch('reorder')
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Save the drag & drop display order of products' })
  @ApiResponse({ status: 200, description: 'Product order saved successfully' })
  @ApiResponse({
    status: 409,
    description: 'List is stale or contains unknown products',
  })
  async reorder(@Body() dto: ReorderDto, @CurrentUser() user?: AuthUser) {
    return this.productService.reorder(dto.ids, user?.tenantId);
  }

  @Patch(':idOrSlug')
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FilesInterceptor('images', 10))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Update an existing product by ID or Slug' })
  @ApiResponse({ status: 200, description: 'Product updated successfully' })
  @ApiResponse({ status: 400, description: 'Validation failed' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - Owner role required' })
  @ApiResponse({ status: 404, description: 'Product not found' })
  @ApiResponse({
    status: 409,
    description: 'Product slug or duplicate variant conflict',
  })
  async update(
    @Param('idOrSlug') idOrSlug: string,
    @Body() dto: UpdateProductDto,
    @UploadedFiles() files?: Express.Multer.File[],
    @CurrentUser() user?: AuthUser,
  ) {
    return this.productService.update(idOrSlug, dto, files, user?.tenantId);
  }

  @Delete(':idOrSlug')
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete product by ID or Slug' })
  @ApiResponse({ status: 200, description: 'Product deleted successfully' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - Owner role required' })
  @ApiResponse({ status: 404, description: 'Product not found' })
  async remove(
    @Param('idOrSlug') idOrSlug: string,
    @CurrentUser() user?: AuthUser,
  ) {
    return this.productService.remove(idOrSlug, user?.tenantId);
  }
}
