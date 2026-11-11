import { IsNumber, IsOptional, IsPositive, IsString } from 'class-validator';

export class OrderItemInputDto {
  @IsString()
  productId: string;

  @IsNumber()
  @IsPositive()
  quantity: number;

  /** The price agreed with this client (dealers each get their own). Omitted — the price list. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  price?: number;
}
