import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import {
  DiscountStatus,
  DiscountType,
} from '../../../../../prisma/generated/client';
import { ToTrimmed } from '../../../../common/transformers/query.transformers';

export class DiscountQueryDto {
  @ApiPropertyOptional({
    example: 'EID',
    description: 'Search string matching discount code or title',
  })
  @ToTrimmed()
  @IsString()
  @IsOptional()
  search?: string;

  @ApiPropertyOptional({
    enum: DiscountStatus,
    description: 'Filter discounts by status (ACTIVE, SCHEDULED, EXPIRED, DISABLED)',
  })
  @IsEnum(DiscountStatus)
  @IsOptional()
  status?: DiscountStatus;

  @ApiPropertyOptional({
    enum: DiscountType,
    description:
      'Filter discounts by type (PERCENTAGE, FIXED_AMOUNT, FREE_SHIPPING)',
  })
  @IsEnum(DiscountType)
  @IsOptional()
  type?: DiscountType;

  @ApiPropertyOptional({
    default: 1,
    description: 'Page number for pagination',
  })
  @IsInt()
  @Min(1)
  @IsOptional()
  @Type(() => Number)
  page?: number = 1;

  @ApiPropertyOptional({
    default: 20,
    description: 'Number of items per page (max 100)',
  })
  @IsInt()
  @Min(1)
  @Max(100)
  @IsOptional()
  @Type(() => Number)
  limit?: number = 20;
}
