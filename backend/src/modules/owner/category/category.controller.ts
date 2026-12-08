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
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CategoryService } from './category.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { ReorderDto } from '../../../common/dto/reorder.dto';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { TenantRbacGuard } from '../../../common/guards/tenant-rbac.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import {
  CurrentUser,
  type AuthUser,
} from '../../../common/decorators/current-user.decorator';
import { UserRole } from '../../../../prisma/generated/client';

@ApiTags('(Owner) Categories')
@Controller('owner/categories')
export class CategoryController {
  constructor(private readonly categoryService: CategoryService) {}

  @Post()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.OWNER)
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FileInterceptor('image'))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Create a new category or subcategory with optional image file',
  })
  @ApiResponse({ status: 201, description: 'Category created successfully' })
  @ApiResponse({ status: 400, description: 'Validation failed' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - Owner role required' })
  @ApiResponse({
    status: 404,
    description: 'Tenant or parent category not found',
  })
  @ApiResponse({
    status: 409,
    description: 'Category slug or name already exists',
  })
  async create(
    @Body() dto: CreateCategoryDto,
    @UploadedFile() file?: Express.Multer.File,
    @CurrentUser() user?: AuthUser,
  ) {
    return this.categoryService.create(dto, file, user?.tenantId);
  }

  @Get()
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get all categories for owner tenant or public storefront',
  })
  @ApiResponse({
    status: 200,
    description: 'Categories retrieved successfully',
  })
  async findAll(@CurrentUser() user?: AuthUser) {
    return this.categoryService.findAll(user?.tenantId);
  }

  @Get(':idOrSlug')
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get single category details by ID or Slug' })
  @ApiResponse({
    status: 200,
    description: 'Category details retrieved successfully',
  })
  @ApiResponse({ status: 404, description: 'Category not found' })
  async findOne(
    @Param('idOrSlug') idOrSlug: string,
    @CurrentUser() user?: AuthUser,
  ) {
    return this.categoryService.findOne(idOrSlug, user?.tenantId);
  }

  // Must be declared before ':idOrSlug' so "reorder" is not taken as a slug
  @Patch('reorder')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.OWNER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Save the drag & drop display order of sibling categories (same parent)',
  })
  @ApiResponse({
    status: 200,
    description: 'Category order saved successfully',
  })
  @ApiResponse({
    status: 409,
    description: 'List is stale, mixes parents, or contains unknown categories',
  })
  async reorder(@Body() dto: ReorderDto, @CurrentUser() user?: AuthUser) {
    return this.categoryService.reorder(dto.ids, user?.tenantId);
  }

  @Patch(':idOrSlug')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.OWNER)
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('image'))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Update an existing category or subcategory with optional image file',
  })
  @ApiResponse({ status: 200, description: 'Category updated successfully' })
  @ApiResponse({ status: 400, description: 'Validation failed' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - Owner role required' })
  @ApiResponse({ status: 404, description: 'Category or parent not found' })
  @ApiResponse({
    status: 409,
    description: 'Category slug or subcategory name conflict',
  })
  async update(
    @Param('idOrSlug') idOrSlug: string,
    @Body() dto: UpdateCategoryDto,
    @UploadedFile() file?: Express.Multer.File,
    @CurrentUser() user?: AuthUser,
  ) {
    return this.categoryService.update(idOrSlug, dto, file, user?.tenantId);
  }

  @Delete(':idOrSlug')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.OWNER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a category or subcategory' })
  @ApiResponse({ status: 200, description: 'Category deleted successfully' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - Owner role required' })
  @ApiResponse({ status: 404, description: 'Category not found' })
  async remove(
    @Param('idOrSlug') idOrSlug: string,
    @CurrentUser() user?: AuthUser,
  ) {
    return this.categoryService.remove(idOrSlug, user?.tenantId);
  }
}
