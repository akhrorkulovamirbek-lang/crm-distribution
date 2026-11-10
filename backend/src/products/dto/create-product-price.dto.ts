import { IsNumber, IsPositive } from 'class-validator';

export class CreateProductPriceDto {
  @IsNumber()
  @IsPositive()
  price: number;
}
