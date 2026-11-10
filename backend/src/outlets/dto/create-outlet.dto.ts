import { IsNumber, IsOptional, IsString } from 'class-validator';

export class CreateOutletDto {
  @IsString()
  clientId: string;

  @IsOptional()
  @IsString()
  legalEntityId?: string;

  @IsString()
  regionId: string;

  @IsString()
  name: string;

  // Defaults to the creating user when omitted.
  @IsOptional()
  @IsString()
  assignedManagerId?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsNumber()
  latitude?: number;

  @IsOptional()
  @IsNumber()
  longitude?: number;

  @IsOptional()
  @IsString()
  contactPerson?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  telegram?: string;

  @IsOptional()
  @IsString()
  deliveryAddress?: string;

  @IsOptional()
  @IsString()
  comment?: string;
}
