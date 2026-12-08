import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsString,
} from 'class-validator';

/**
 * Body for drag & drop reorder endpoints.
 * `ids` is the desired display order (top to bottom) of the items the user sees.
 * It may be the full list or a filtered subset: items not included keep their slots.
 * Each entry may be an id or a slug.
 */
export class ReorderDto {
  @ApiProperty({
    type: [String],
    description: 'Item ids (or slugs) in the desired display order',
    example: ['id-3', 'id-1', 'id-2'],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5000)
  @ArrayUnique()
  @IsString({ each: true })
  ids: string[];
}
