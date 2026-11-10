import { IsIn, IsObject, IsOptional, IsString } from 'class-validator';

export class CreateExportDto {
  @IsString()
  type: string;

  @IsOptional()
  @IsIn(['xlsx', 'csv'])
  format?: 'xlsx' | 'csv';

  /** The filters currently applied on the screen being exported (§46). Unknown keys are ignored. */
  @IsOptional()
  @IsObject()
  filters?: Record<string, unknown>;
}
