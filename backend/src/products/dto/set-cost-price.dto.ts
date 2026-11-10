import { IsNumber, IsOptional, Min } from 'class-validator';

export class SetCostPriceDto {
  /** Per unit of the product; null clears it. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  costPrice?: number | null;
}
