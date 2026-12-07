import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Transform } from 'class-transformer';

export class SubscribeNewsletterDto {
  @IsEmail({}, { message: 'Please enter a valid email address' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  email: string;
}

export class CreateProductAlertDto {
  @IsString()
  @IsNotEmpty()
  productId: string;

  @IsIn(['stock', 'price'])
  type: 'stock' | 'price';

  @IsString()
  @MinLength(6, { message: 'Enter a valid email or phone number' })
  @MaxLength(160)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  contact: string;

  @IsString()
  @IsOptional()
  @MaxLength(80)
  color?: string;

  @IsString()
  @IsOptional()
  @MaxLength(40)
  size?: string;
}
