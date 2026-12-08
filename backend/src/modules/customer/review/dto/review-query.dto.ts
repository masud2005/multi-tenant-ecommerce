import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  Max,
  Min,
} from 'class-validator';
import {
  ToBoolean,
  ToStringList,
} from '../../../../common/transformers/query.transformers';

export class ReviewQueryDto {
  @ApiPropertyOptional({
    description: 'Page number for pagination',
    default: 1,
    example: 1,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  page?: number = 1;

  @ApiPropertyOptional({
    description: 'Number of reviews per page',
    default: 20,
    example: 20,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  @IsOptional()
  limit?: number = 20;

  @ApiPropertyOptional({
    description: 'Filter reviews by specific star rating (1 to 5)',
    example: 5,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  @IsOptional()
  rating?: number;

  @ApiPropertyOptional({
    description: 'Filter reviews that contain photos only',
    example: true,
  })
  @ToBoolean() // reads the raw value: implicit conversion would turn "false" into true
  @IsBoolean()
  @IsOptional()
  withPhotosOnly?: boolean;

  @ApiPropertyOptional({
    description: 'Several star ratings at once, comma separated (e.g. 4,5)',
    example: '4,5',
    type: String,
  })
  @ToStringList()
  @IsArray()
  @ArrayMaxSize(5)
  @IsIn(['1', '2', '3', '4', '5'], { each: true })
  @IsOptional()
  ratings?: string[];

  @ApiPropertyOptional({
    description: 'Only reviews with a written description (15+ characters)',
    example: true,
  })
  @ToBoolean()
  @IsBoolean()
  @IsOptional()
  withDescription?: boolean;

  @ApiPropertyOptional({
    description: 'Sort criteria for reviews',
    enum: [
      'recent',
      'rating_high',
      'rating_low',
      'helpful',
      'createdAt',
      'rating',
    ],
    default: 'recent',
    example: 'recent',
  })
  @IsIn([
    'recent',
    'rating_high',
    'rating_low',
    'helpful',
    'createdAt',
    'rating',
  ])
  @IsOptional()
  sortBy?:
    | 'recent'
    | 'rating_high'
    | 'rating_low'
    | 'helpful'
    | 'createdAt'
    | 'rating' = 'recent';

  @ApiPropertyOptional({
    description: 'Sort direction order',
    enum: ['asc', 'desc'],
    default: 'desc',
    example: 'desc',
  })
  @IsIn(['asc', 'desc'])
  @IsOptional()
  sortOrder?: 'asc' | 'desc' = 'desc';
}
