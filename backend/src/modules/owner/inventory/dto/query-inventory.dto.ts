import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { ToTrimmed } from '../../../../common/transformers/query.transformers';

export enum InventoryStockFilter {
  ALL = 'all',
  LOW = 'low', // লো স্টক (১ থেকে ৫ এর মধ্যে)
  OUT = 'out', // স্টক শূন্য (০)
}

export class QueryInventoryDto {
  @ApiPropertyOptional({
    description: 'Search term for product title or variant SKU',
    example: 'Cotton Panjabi',
  })
  @ToTrimmed()
  @IsString()
  @IsOptional()
  search?: string;

  @ApiPropertyOptional({
    enum: InventoryStockFilter,
    default: InventoryStockFilter.ALL,
    description: 'Filter by inventory stock status (all, low, out)',
  })
  @IsEnum(InventoryStockFilter)
  @IsOptional()
  stockStatus?: InventoryStockFilter = InventoryStockFilter.ALL;

  @ApiPropertyOptional({
    description: 'Filter by Category ID or Slug',
    example: 'men',
  })
  @IsString()
  @IsOptional()
  category?: string;

  @ApiPropertyOptional({
    description: 'Filter by Brand ID or Slug',
    example: 'tanti-studio',
  })
  @IsString()
  @IsOptional()
  brand?: string;

  @ApiPropertyOptional({
    description: 'Page number for pagination',
    default: 1,
    example: 1,
  })
  @IsInt()
  @Min(1)
  @IsOptional()
  @Type(() => Number)
  page?: number = 1;

  @ApiPropertyOptional({
    description: 'Items per page',
    default: 50,
    example: 50,
  })
  @IsInt()
  @Min(1)
  @Max(100)
  @IsOptional()
  @Type(() => Number)
  limit?: number = 50;

  @ApiPropertyOptional({
    description: 'Sort by field: stock, title, sku, updatedAt, createdAt',
    default: 'updatedAt',
    example: 'updatedAt',
  })
  @IsIn(['stock', 'title', 'sku', 'updatedAt', 'createdAt'])
  @IsOptional()
  sortBy?: string = 'updatedAt';

  @ApiPropertyOptional({
    description: 'Sort direction: asc or desc',
    default: 'desc',
    example: 'desc',
  })
  @IsIn(['asc', 'desc'])
  @IsOptional()
  sortOrder?: 'asc' | 'desc' = 'desc';
}

export class QueryStockMovementsDto {
  @ApiPropertyOptional({ description: 'Page number', default: 1, example: 1 })
  @IsInt()
  @Min(1)
  @IsOptional()
  @Type(() => Number)
  page?: number = 1;

  @ApiPropertyOptional({
    description:
      'Movements per page (up to 200 accepted for older clients; 100 recommended)',
    default: 100,
    example: 25,
  })
  @IsInt()
  @Min(1)
  @Max(200)
  @IsOptional()
  @Type(() => Number)
  limit?: number = 100;

  @ApiPropertyOptional({
    description: 'Search by SKU, product title, reference, note or actor',
    example: 'PNJ-001',
  })
  @ToTrimmed()
  @IsString()
  @IsOptional()
  search?: string;
}
