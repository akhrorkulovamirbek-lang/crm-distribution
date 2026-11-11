import { IsEnum, IsIn, IsOptional, IsString } from 'class-validator';

const CLIENT_STATUSES = ['ACTIVE', 'TEMPORARILY_INACTIVE', 'BLOCKED', 'ARCHIVED'] as const;

export class UpdateClientDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  regionId?: string;

  @IsOptional()
  @IsString()
  assignedManagerId?: string;

  @IsOptional()
  @IsEnum(CLIENT_STATUSES)
  status?: (typeof CLIENT_STATUSES)[number];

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
