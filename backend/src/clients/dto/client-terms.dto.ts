import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsNumber, IsOptional, IsString, Matches, MaxLength, Min, ValidateNested } from 'class-validator';

export class SetClientPriceDto {
  @IsString()
  productId: string;

  /** Per unit of the product; null — back to the price list. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  price?: number | null;
}

export class SetSalesPlanDto {
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  tonnes: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amount?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export class MonthParam {
  @Matches(MONTH_PATTERN)
  month: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** One price for one product, for several clients at once, over a period. */
export class BulkClientPriceDto {
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  clientIds: string[];

  @IsString()
  productId: string;

  /** null — the price list for this period. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  price?: number | null;

  /** First day, YYYY-MM-DD. */
  @Matches(DAY)
  from: string;

  /** Last day, YYYY-MM-DD; omitted — until changed. */
  @IsOptional()
  @Matches(DAY)
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

/** One cell of the day's price table: a client's price for a product; null — the price list. */
export class DayClientPriceItem {
  @IsString()
  clientId: string;

  @IsString()
  productId: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  price?: number | null;
}

/** The day's prices for many clients at once — each starts today and holds until the next entry. */
export class DayClientPricesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5000)
  @ValidateNested({ each: true })
  @Type(() => DayClientPriceItem)
  items: DayClientPriceItem[];
}
