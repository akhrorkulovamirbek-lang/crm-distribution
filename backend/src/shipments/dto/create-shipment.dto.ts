import { ArrayMinSize, IsArray, IsNumber, IsOptional, IsPositive, IsString, MaxLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class ShipmentItemInputDto {
  @IsString()
  orderItemId: string;

  @IsNumber()
  @IsPositive()
  quantity: number;
}

export class CreateShipmentDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ShipmentItemInputDto)
  items: ShipmentItemInputDto[];

  @IsOptional()
  @IsString()
  comment?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  vehicleNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  driverName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  driverPhone?: string;
}
