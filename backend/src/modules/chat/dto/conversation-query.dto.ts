import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { ToTrimmed } from '../../../common/transformers/query.transformers';

export class ConversationQueryDto {
  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @ToTrimmed()
  @IsString()
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}
