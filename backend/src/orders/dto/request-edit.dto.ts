import { IsDateString, IsOptional, IsString } from 'class-validator';

export class RequestEditDto {
  @IsString()
  reason: string;

  @IsOptional()
  @IsString()
  comment?: string;

  @IsOptional()
  @IsDateString()
  desiredShipmentDate?: string;
}
