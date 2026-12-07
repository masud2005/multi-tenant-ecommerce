import { IsObject } from 'class-validator';

export class UpdateLandingDto {
  @IsObject()
  config!: Record<string, unknown>;
}
