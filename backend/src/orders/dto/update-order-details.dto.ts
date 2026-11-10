import { ArrayMinSize, IsArray, IsIn, IsNumber, IsOptional, IsPositive, IsString, MaxLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class OrderItemQuantityDto {
  @IsString()
  orderItemId: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  quantity: number;
}

/** Everything the "Изменить" dialog of the order list can change. */
export class UpdateOrderDetailsDto {
  /** Empty string clears it. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  vehicleNumber?: string;

  /** BULK, BAG, or "" to clear. */
  @IsOptional()
  @IsIn(['BULK', 'BAG', ''])
  packaging?: 'BULK' | 'BAG' | '';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => OrderItemQuantityDto)
  items?: OrderItemQuantityDto[];

  /** Why — required when a confirmed order's quantities change (that goes to approval). */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
