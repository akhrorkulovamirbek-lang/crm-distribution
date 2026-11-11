import { Type } from 'class-transformer';
import { IsArray, IsNumber, IsOptional, IsPositive, IsString, ValidateNested } from 'class-validator';

class CreditPreviewItemDto {
  @IsString()
  productId: string;

  @IsNumber()
  @IsPositive()
  quantity: number;

  @IsOptional()
  @IsNumber()
  @IsPositive()
  price?: number;
}

/** What the "Хватит ли лимита?" panel of the order form sends while the order is being typed. */
export class CreditPreviewDto {
  @IsString()
  legalEntityId: string;

  /** May be empty: the panel then shows the legal entity's position before any goods are added. */
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreditPreviewItemDto)
  items: CreditPreviewItemDto[];
}
