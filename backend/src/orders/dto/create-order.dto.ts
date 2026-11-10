import { ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { OrderItemInputDto } from './order-item-input.dto.js';

export class CreateOrderDto {
  @IsString()
  clientId: string;

  @IsString()
  legalEntityId: string;

  @IsString()
  warehouseId: string;

  @IsOptional()
  @IsString()
  outletId?: string;

  // Defaults to the creating user when omitted.
  @IsOptional()
  @IsString()
  assignedManagerId?: string;

  @IsOptional()
  @IsString()
  comment?: string;

  /** Гос. номер машины, которая приедет за товаром. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  vehicleNumber?: string;

  /** Навал (BULK) или мешок (BAG). */
  @IsOptional()
  @IsIn(['BULK', 'BAG'])
  packaging?: 'BULK' | 'BAG';

  @IsOptional()
  @IsDateString()
  desiredShipmentDate?: string;

  @IsOptional()
  @IsBoolean()
  useBonus?: boolean;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => OrderItemInputDto)
  items: OrderItemInputDto[];
}
