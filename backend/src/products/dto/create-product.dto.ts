import { IsIn, IsInt, IsNumber, IsOptional, IsPositive, IsString, Max, Min } from 'class-validator';

export class CreateProductDto {
  @IsString()
  sku: string;

  @IsString()
  name: string;

  @IsString()
  unit: string;

  /** FINISHED (sold) or RAW (сырьё: kept in stock, never sold). Default FINISHED. */
  @IsOptional()
  @IsIn(['FINISHED', 'RAW'])
  kind?: 'FINISHED' | 'RAW';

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

  /** §49 "низкие остатки": the dashboard flags the product once less than this is available. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  minStock?: number;

  // If given, creates the first §17 price history row in the same transaction.
  @IsOptional()
  @IsNumber()
  @IsPositive()
  price?: number;

  /** Срок поставки сырья в днях (для прогноза закупа). */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  leadTimeDays?: number;
}
