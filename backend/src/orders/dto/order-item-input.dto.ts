import { IsNumber, IsPositive, IsString } from 'class-validator';

export class OrderItemInputDto {
  @IsString()
  productId: string;

  @IsNumber()
  @IsPositive()
  quantity: number;
}
