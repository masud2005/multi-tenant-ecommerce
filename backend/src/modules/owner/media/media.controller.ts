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
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { MediaService } from './media.service';
import { QueryMediaDto } from './dto/query-media.dto';
import { CreateMediaDto } from './dto/create-media.dto';
import { UpdateMediaDto } from './dto/update-media.dto';
import { BulkDeleteMediaDto } from './dto/bulk-delete-media.dto';
import { RegisterUploadsDto, SignUploadDto } from './dto/direct-upload.dto';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { TenantRbacGuard } from '../../../common/guards/tenant-rbac.guard';
import { RbacPermission } from '../../../common/decorators/rbac.decorator';
import {
  CurrentUser,
  type AuthUser,
} from '../../../common/decorators/current-user.decorator';

@ApiTags('(Owner) Media Library')
@Controller('owner/media')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, TenantRbacGuard)
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'List store media assets with filtering and pagination',
  })
  @ApiResponse({
    status: 200,
    description: 'Media assets retrieved successfully',
  })
  async getMedia(@Query() query: QueryMediaDto, @CurrentUser() user: AuthUser) {
    return this.mediaService.getMedia(query, user.tenantId);
  }

  @Post('upload')
  @RbacPermission('media', 'create')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'Image file (PNG, JPG, WebP, AVIF, GIF · max 15MB)',
        },
        alt: {
          type: 'string',
          description: 'Optional accessibility alt text',
        },
      },
      required: ['file'],
    },
  })
  @ApiOperation({ summary: 'Upload an image file to Cloudinary media library' })
  @ApiResponse({ status: 201, description: 'Image uploaded successfully' })
  async uploadMediaFile(
    @UploadedFile() file: Express.Multer.File,
    @Body('alt') alt: string | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    return this.mediaService.uploadMediaFile(file, alt, user.tenantId);
  }

  @Post('upload/sign')
  @RbacPermission('media', 'create')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get signed params for direct browser-to-Cloudinary upload',
  })
  @ApiResponse({ status: 200, description: 'Signatures created' })
  async signUploads(@Body() dto: SignUploadDto, @CurrentUser() user: AuthUser) {
    return this.mediaService.createUploadSignatures(dto, user.tenantId);
  }

  @Post('upload/register')
  @RbacPermission('media', 'create')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Register images already uploaded directly to Cloudinary',
  })
  @ApiResponse({ status: 201, description: 'Images registered' })
  async registerUploads(
    @Body() dto: RegisterUploadsDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.mediaService.registerUploads(dto, user.tenantId);
  }

  @Post('upload/bulk')
  @RbacPermission('media', 'create')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FilesInterceptor('files', 20))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          items: { type: 'string', format: 'binary' },
          description:
            'Up to 20 image files (PNG, JPG, WebP, AVIF, GIF · max 15MB each)',
        },
      },
      required: ['files'],
    },
  })
  @ApiOperation({
    summary: 'Bulk upload multiple image files to Cloudinary media library',
  })
  @ApiResponse({ status: 201, description: 'Images processed' })
  async uploadMediaFilesBulk(
    @UploadedFiles() files: Express.Multer.File[],
    @CurrentUser() user: AuthUser,
  ) {
    return this.mediaService.uploadMediaFilesBulk(files, user.tenantId);
  }

  @Post()
  @RbacPermission('media', 'create')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Save new media asset record' })
  @ApiResponse({ status: 201, description: 'Media asset created successfully' })
  async createMedia(
    @Body() dto: CreateMediaDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.mediaService.createMedia(dto, user.tenantId);
  }

  @Patch(':id')
  @RbacPermission('media', 'update')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update media asset alt text or title' })
  @ApiResponse({ status: 200, description: 'Media asset updated successfully' })
  async updateMedia(
    @Param('id') id: string,
    @Body() dto: UpdateMediaDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.mediaService.updateMedia(id, dto, user.tenantId);
  }

  @Post('bulk-delete')
  @RbacPermission('media', 'delete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Delete multiple media assets from Cloudinary storage and database',
  })
  @ApiResponse({ status: 200, description: 'Media assets processed' })
  async deleteMediaBulk(
    @Body() dto: BulkDeleteMediaDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.mediaService.deleteMediaBulk(dto.ids, user.tenantId);
  }

  @Delete(':id')
  @RbacPermission('media', 'delete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete media asset from library' })
  @ApiResponse({ status: 200, description: 'Media asset deleted successfully' })
  async deleteMedia(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.mediaService.deleteMedia(id, user.tenantId);
  }
}
