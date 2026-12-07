import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  UseGuards,
  Req,
  Header,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ThemeService } from '../services/theme.service';
import { CreateThemeDto } from '../dto/create-theme.dto';
import { UpdateThemeDto } from '../dto/update-theme.dto';
import { PublishThemeDto } from '../dto/publish-theme.dto';
import { JwtAuthGuard } from '../../../../common/guards/jwt-auth.guard';
import { TenantRbacGuard } from '../../../../common/guards/tenant-rbac.guard';
import { RbacPermission } from '../../../../common/decorators/rbac.decorator';
import { UpdateLandingDto } from '../dto/update-landing.dto';
import type { StoreRequest } from '../../../../common/guards/store-domain.guard';
import {
  CurrentUser,
  type AuthUser,
} from '../../../../common/decorators/current-user.decorator';

@ApiTags('(Owner) Theme')
@Controller('owner/theme')
export class ThemeController {
  constructor(private readonly themeService: ThemeService) {}

  // GET /owner/theme - returns live theme and all themes for the owner tenant
  @Get()
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get current tenant themes and version history' })
  @ApiResponse({
    status: 200,
    description: 'Theme data retrieved successfully',
  })
  async findAll(@CurrentUser() user: AuthUser) {
    return this.themeService.findAll(user.tenantId);
  }

  // GET /owner/theme/live - public storefront endpoint for active live theme
  @Get('live')
  @Header('Cache-Control', 'no-store')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get currently active live theme for the storefront (public)',
  })
  @ApiResponse({
    status: 200,
    description: 'Live theme retrieved successfully',
  })
  async getLiveTheme(@Req() request: StoreRequest) {
    return this.themeService.getLiveTheme(request.storeTenantId);
  }

  @Patch('landing')
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @RbacPermission('theme', 'update')
  async updateLanding(
    @Body() dto: UpdateLandingDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.themeService.updateLanding(user.tenantId, dto.config);
  }

  // GET /owner/theme/:id - returns single theme details by ID
  @Get(':id')
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get single theme details' })
  @ApiResponse({
    status: 200,
    description: 'Theme details retrieved successfully',
  })
  async findOne(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.themeService.findOne(id, user.tenantId);
  }

  // POST /owner/theme - creates a new draft theme
  @Post()
  @RbacPermission('theme', 'update')
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new draft theme' })
  @ApiResponse({ status: 201, description: 'Theme created successfully' })
  async create(@Body() dto: CreateThemeDto, @CurrentUser() user: AuthUser) {
    return this.themeService.create(dto, user.tenantId);
  }

  // PATCH /owner/theme/:id - saves draft changes to design tokens and brand settings
  @Patch(':id')
  @RbacPermission('theme', 'update')
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Update theme design tokens and brand settings (Save Draft)',
  })
  @ApiResponse({ status: 200, description: 'Theme draft saved successfully' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateThemeDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.themeService.update(id, dto, user.tenantId);
  }

  // POST /owner/theme/:id/publish - publishes theme draft live and creates version snapshot
  @Post(':id/publish')
  @RbacPermission('theme', 'update')
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Publish theme live to storefront' })
  @ApiResponse({ status: 200, description: 'Theme published successfully' })
  async publish(
    @Param('id') id: string,
    @Body() dto: PublishThemeDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.themeService.publish(id, dto, user.tenantId, user);
  }

  // POST /owner/theme/:id/restore/:versionId - restores theme tokens and sections from past version
  @Post(':id/restore/:versionId')
  @RbacPermission('theme', 'update')
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restore theme from a past version snapshot' })
  @ApiResponse({ status: 200, description: 'Theme restored successfully' })
  async restoreVersion(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.themeService.restoreVersion(id, versionId, user.tenantId);
  }
}
