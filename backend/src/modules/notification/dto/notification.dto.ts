import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ToBoolean,
  ToTrimmed,
} from '../../../common/transformers/query.transformers';

export enum NotificationType {
  ORDER = 'ORDER',
  INVENTORY = 'INVENTORY',
  PAYMENT = 'PAYMENT',
  SYSTEM = 'SYSTEM',
}

export class QueryNotificationDto {
  @ApiPropertyOptional({ description: 'Page number', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({
    description: 'Items per page',
    default: 20,
    maximum: 100,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({ description: 'Filter only unread notifications' })
  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  unreadOnly?: boolean;

  @ApiPropertyOptional({
    description: 'Filter by type (ORDER, INVENTORY, PAYMENT, SYSTEM, ...)',
  })
  @IsOptional()
  @ToTrimmed()
  @IsString()
  @MaxLength(50)
  type?: string;

  @ApiPropertyOptional({ description: 'Search title or message' })
  @IsOptional()
  @ToTrimmed()
  @IsString()
  @MaxLength(200)
  search?: string;
}

export interface SendNotificationOptions {
  tenantId: string;
  /** Required for in-app + socket notifications. Omit for email-only (e.g. guest checkout). */
  userId?: string;
  title: string;
  message: string;
  type?: NotificationType | string;
  link?: string;
  email?: {
    to: string;
    subject: string;
    html: string;
  };
}

export type TemplateVarMap = Record<string, string | number | null | undefined>;

export interface SendFromTemplateOptions {
  tenantId: string;
  /** Canonical template key, e.g. NEW_ORDER */
  key: string;
  userId?: string;
  /** Recipient email — required if template.email is enabled */
  emailTo?: string | null;
  type?: NotificationType | string;
  link?: string;
  vars?: TemplateVarMap;
}
