import { IsIn, IsOptional, IsString } from 'class-validator';

export class CreateClientDto {
  @IsString()
  name: string;

  @IsString()
  regionId: string;

  // Defaults to the creating user when omitted.
  @IsOptional()
  @IsString()
  assignedManagerId?: string;

  /** Дилер, РБУ, ЖБИ, стройобъект, биржа — for grouping in reports. */
  @IsOptional()
  @IsIn(['DEALER', 'CONCRETE_PLANT', 'PRECAST_PLANT', 'CONSTRUCTION', 'EXCHANGE', 'OTHER'])
  clientType?: 'DEALER' | 'CONCRETE_PLANT' | 'PRECAST_PLANT' | 'CONSTRUCTION' | 'EXCHANGE' | 'OTHER';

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
  comment?: string;

  /** The dealer this client buys through; null on update unlinks it. */
  @IsOptional()
  @IsString()
  dealerId?: string | null;
}
