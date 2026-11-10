import { IsDateString, IsOptional, IsString } from 'class-validator';

export class UpdateOrderDto {
  @IsOptional()
  @IsString()
  comment?: string;

  @IsOptional()
  @IsDateString()
  desiredShipmentDate?: string;
}
