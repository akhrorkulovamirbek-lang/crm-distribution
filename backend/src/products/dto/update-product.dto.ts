import { IsEnum, IsInt, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';

const PRODUCT_STATUSES = ['ACTIVE', 'ARCHIVED'] as const;

export class UpdateProductDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  unit?: string;

  @IsOptional()
  @IsEnum(PRODUCT_STATUSES)
  status?: (typeof PRODUCT_STATUSES)[number];

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  barcode?: string;

  @IsOptional()
  @IsNumber()
  costPrice?: number;

  @IsOptional()
  @IsNumber()
  minOrderQty?: number;

  /** `null` clears it — the product then falls back to the default low-stock threshold. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  minStock?: number | null;

  /** Срок поставки сырья в днях (для прогноза закупа). */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  leadTimeDays?: number | null;
}
