import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  PaymentMethod,
  PaymentStatus,
} from '../../../../../prisma/generated/client';
import { ToTrimmed } from '../../../../common/transformers/query.transformers';

const toEnumValue = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() !== ''
    ? value.trim().toUpperCase().replace(/\s+/g, '_')
    : undefined;

export class PaymentQueryDto {
  @ApiPropertyOptional({
    example: 'TN-10024',
    description:
      'Search order number, customer name, email, phone, or TrxID / sender number',
  })
  @IsOptional()
  @ToTrimmed()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({
    enum: PaymentMethod,
    description: 'Filter records by payment method (BKASH, NAGAD, COD, ...)',
  })
  @IsOptional()
  @Transform(toEnumValue)
  @IsEnum(PaymentMethod)
  method?: PaymentMethod;

  @ApiPropertyOptional({
    enum: PaymentStatus,
    description:
      'Filter records by record status (PAID, PENDING, FAILED, REFUNDED, ...)',
  })
  @IsOptional()
  @Transform(toEnumValue)
  @IsEnum(PaymentStatus)
  status?: PaymentStatus;

  @ApiPropertyOptional({
    example: '2026-10-01',
    description: 'Records on or after this date (YYYY-MM-DD or ISO)',
  })
  @IsOptional()
  @ToTrimmed()
  @IsString()
  startDate?: string;

  @ApiPropertyOptional({
    example: '2026-10-31',
    description: 'Records on or before this date (YYYY-MM-DD or ISO)',
  })
  @IsOptional()
  @ToTrimmed()
  @IsString()
  endDate?: string;

  @ApiPropertyOptional({ default: 1, description: 'Page number' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 25, maximum: 100, description: 'Page size' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 25;
}
