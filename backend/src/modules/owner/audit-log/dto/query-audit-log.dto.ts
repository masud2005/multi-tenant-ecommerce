import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { ToTrimmed } from '../../../../common/transformers/query.transformers';

export class QueryAuditLogDto {
  @ApiPropertyOptional({
    description:
      'Filter by category (e.g. Auth, Order, Product, Staff, Settings)',
  })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional({ description: 'Filter by actor name or email' })
  @IsOptional()
  @IsString()
  actor?: string;

  @ApiPropertyOptional({
    description: 'Filter by action (case-insensitive partial match)',
  })
  @IsOptional()
  @ToTrimmed()
  @IsString()
  action?: string;

  @ApiPropertyOptional({
    description: 'Search term across action, resource or actor',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}
