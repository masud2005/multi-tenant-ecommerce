import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class SignUploadFileDto {
  @ApiProperty({ example: 'kurta.jpg' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'image/jpeg' })
  @IsString()
  @IsNotEmpty()
  type: string;

  @ApiProperty({ example: 2048000 })
  @IsInt()
  @Min(1)
  @Max(15 * 1024 * 1024)
  size: number;
}

export class SignUploadDto {
  @ApiProperty({ type: [SignUploadFileDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => SignUploadFileDto)
  files: SignUploadFileDto[];
}

export class RegisterUploadItemDto {
  @ApiProperty({ example: 'kurta.jpg' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ description: 'Cloudinary secure_url returned after upload' })
  @IsString()
  @IsNotEmpty()
  url: string;

  @ApiProperty({ example: 2048000 })
  @IsInt()
  @Min(1)
  bytes: number;

  @ApiPropertyOptional()
  @IsInt()
  @IsOptional()
  width?: number;

  @ApiPropertyOptional()
  @IsInt()
  @IsOptional()
  height?: number;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  alt?: string;
}

export class RegisterUploadsDto {
  @ApiProperty({ type: [RegisterUploadItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => RegisterUploadItemDto)
  items: RegisterUploadItemDto[];
}
