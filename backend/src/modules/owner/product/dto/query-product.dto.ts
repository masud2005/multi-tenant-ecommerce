import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ProductStatus } from './create-product.dto';
import {
  ToBoolean,
  ToStringList,
  ToTrimmed,
} from '../../../../common/transformers/query.transformers';

export const PRODUCT_SORTS = [
  'featured',
  'relevance',
  'newest',
  'price_asc',
  'price_desc',
  'popular',
  'rating',
] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];

export const PRODUCT_SORT_FIELDS = [
  'order',
  'createdAt',
  'price',
  'title',
  'sold',
  'rating',
] as const;

export class QueryProductDto {
  // ---------------------------------------------------------------- scope

  @ApiPropertyOptional({ description: 'Filter by Category ID or Slug' })
  @IsString()
  @IsOptional()
  @ToTrimmed()
  category?: string;

  @ApiPropertyOptional({
    description: 'Filter by Subcategory ID, slug or name (case-insensitive)',
  })
  @IsString()
  @IsOptional()
  @ToTrimmed()
  subcategory?: string;

  @ApiPropertyOptional({ description: 'Filter by Brand ID or Slug' })
  @IsString()
  @IsOptional()
  @ToTrimmed()
  brand?: string;

  @ApiPropertyOptional({
    description:
      'Filter by Collection ID or Slug. Manual collections use their product list, automated (rule) collections are evaluated on the server.',
  })
  @IsString()
  @IsOptional()
  @ToTrimmed()
  collection?: string;

  @ApiPropertyOptional({
    enum: ProductStatus,
    description:
      'Filter by Status (DRAFT, PUBLISHED, ARCHIVED). Ignored on the storefront.',
  })
  @IsEnum(ProductStatus)
  @IsOptional()
  status?: ProductStatus;

  @ApiPropertyOptional({
    description:
      'Search. Every word must match one of: title, slug, short description, tags, brand, category, subcategory, variant color or SKU. Case-insensitive, with synonyms.',
  })
  @IsString()
  @IsOptional()
  @MaxLength(200)
  @ToTrimmed()
  search?: string;

  @ApiPropertyOptional({
    description: 'Only these products (comma separated ids or slugs, max 100)',
    type: String,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @ToStringList()
  ids?: string[];

  @ApiPropertyOptional({
    description:
      'Admin only: preview an automated collection rule (with ruleOp and ruleValue) before saving it',
    enum: ['Tag', 'Title', 'Price'],
  })
  @IsOptional()
  @IsIn(['Tag', 'Title', 'Price'])
  ruleField?: 'Tag' | 'Title' | 'Price';

  @ApiPropertyOptional({
    description: 'Rule operator: contains, equals or is less than',
    enum: ['contains', 'equals', 'is less than'],
  })
  @IsOptional()
  @IsIn(['contains', 'equals', 'is less than'])
  ruleOp?: string;

  @ApiPropertyOptional({ description: 'Rule value' })
  @IsString()
  @IsOptional()
  @MaxLength(200)
  ruleValue?: string;

  // -------------------------------------------------------------- filters

  @ApiPropertyOptional({
    description:
      'Categories or subcategories (comma separated ids, slugs or names). A product matches if its category or subcategory is listed.',
    type: String,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @ToStringList()
  categories?: string[];

  @ApiPropertyOptional({
    description: 'Brands (comma separated ids, slugs or names)',
    type: String,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @ToStringList()
  brands?: string[];

  @ApiPropertyOptional({
    description: 'Variant sizes (comma separated, case-insensitive)',
    type: String,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @ToStringList()
  sizes?: string[];

  @ApiPropertyOptional({
    description: 'Variant colors (comma separated names, case-insensitive)',
    type: String,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @ToStringList()
  colors?: string[];

  @ApiPropertyOptional({ description: 'Filter by bestseller flag' })
  @IsBoolean()
  @IsOptional()
  @ToBoolean()
  isBestseller?: boolean;

  @ApiPropertyOptional({ description: 'Filter by new arrivals flag' })
  @IsBoolean()
  @IsOptional()
  @ToBoolean()
  isNew?: boolean;

  @ApiPropertyOptional({
    description:
      'Only products that can be bought now (available stock or preorder)',
  })
  @IsBoolean()
  @IsOptional()
  @ToBoolean()
  inStock?: boolean;

  @ApiPropertyOptional({
    description: 'Only products with a sale price below the price',
  })
  @IsBoolean()
  @IsOptional()
  @ToBoolean()
  onSale?: boolean;

  @ApiPropertyOptional({
    description:
      'Admin stock filter: low (1-10 available) or out (0 available, not preorder)',
    enum: ['low', 'out'],
  })
  @IsOptional()
  @IsIn(['low', 'out'])
  stock?: 'low' | 'out';

  @ApiPropertyOptional({ description: 'Minimum average rating (0-5)' })
  @IsNumber()
  @Min(0)
  @Max(5)
  @IsOptional()
  @Type(() => Number)
  minRating?: number;

  @ApiPropertyOptional({
    description: 'Minimum price (effective price: sale price if any)',
  })
  @IsNumber()
  @Min(0)
  @IsOptional()
  @Type(() => Number)
  minPrice?: number;

  @ApiPropertyOptional({
    description: 'Maximum price (effective price: sale price if any)',
  })
  @IsNumber()
  @Min(0)
  @IsOptional()
  @Type(() => Number)
  maxPrice?: number;

  // ---------------------------------------------------------- pagination

  @ApiPropertyOptional({
    description: 'Page number for pagination',
    default: 1,
  })
  @IsInt()
  @Min(1)
  @IsOptional()
  @Type(() => Number)
  page?: number = 1;

  @ApiPropertyOptional({ description: 'Items per page (max 100)', default: 50 })
  @IsInt()
  @Min(1)
  @Max(100)
  @IsOptional()
  @Type(() => Number)
  limit?: number = 50;

  // ---------------------------------------------------------------- sort

  @ApiPropertyOptional({
    description:
      'Storefront sort: featured (manual order), relevance, newest, price_asc, price_desc, popular, rating. Takes precedence over sortBy.',
    enum: PRODUCT_SORTS,
  })
  @IsOptional()
  @IsIn(PRODUCT_SORTS)
  sort?: ProductSort;

  @ApiPropertyOptional({
    description:
      'Sort by field: order (manual drag & drop order), createdAt, price, title, sold, rating',
    default: 'order',
  })
  @IsString()
  @IsOptional()
  sortBy?: string;

  @ApiPropertyOptional({
    description:
      'Sort direction: asc or desc. Defaults to asc for order, desc for every other field',
  })
  @IsString()
  @IsOptional()
  sortOrder?: 'asc' | 'desc';
}
