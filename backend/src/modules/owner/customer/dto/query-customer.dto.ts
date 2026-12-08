import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { CustomerSegment } from '../../../../../prisma/generated/client';
import { ToTrimmed } from '../../../../common/transformers/query.transformers';

export const CUSTOMER_STATUS_FILTERS = ['all', 'active', 'inactive'] as const;
export type CustomerStatusFilter = (typeof CUSTOMER_STATUS_FILTERS)[number];

export class QueryCustomerDto {
  @ApiPropertyOptional({ description: 'Search by name, email, phone, or tags' })
  @IsOptional()
  @ToTrimmed()
  @IsString()
  search?: string;

  @ApiPropertyOptional({
    enum: CUSTOMER_STATUS_FILTERS,
    description: 'Filter by account status (all, active, inactive)',
    default: 'all',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim()
      ? value.trim().toLowerCase()
      : undefined,
  )
  @IsIn(CUSTOMER_STATUS_FILTERS)
  status?: CustomerStatusFilter;

  @ApiPropertyOptional({
    enum: CustomerSegment,
    description: 'Filter by customer segment',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim()
      ? value.trim().toUpperCase()
      : undefined,
  )
  @IsEnum(CustomerSegment)
  segment?: CustomerSegment;

  @ApiPropertyOptional({ description: 'Page number', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ description: 'Items per page (max 100)', default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 50;

  @ApiPropertyOptional({
    description: 'Field to sort by',
    default: 'createdAt',
  })
  @IsOptional()
  @IsString()
  sortBy?: string = 'createdAt';

  @ApiPropertyOptional({
    enum: ['asc', 'desc'],
    description: 'Sort direction',
    default: 'desc',
  })
  @IsOptional()
  @IsString()
  sortOrder?: 'asc' | 'desc' = 'desc';
}
