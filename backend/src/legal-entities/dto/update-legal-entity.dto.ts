import { IsDateString, IsEnum, IsOptional, IsString } from 'class-validator';

const LEGAL_ENTITY_STATUSES = ['ACTIVE', 'ARCHIVED'] as const;

export class UpdateLegalEntityDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  inn?: string;

  @IsOptional()
  @IsString()
  legalAddress?: string;

  @IsOptional()
  @IsString()
  bankAccount?: string;

  @IsOptional()
  @IsString()
  bank?: string;

  @IsOptional()
  @IsString()
  mfo?: string;

  @IsOptional()
  @IsEnum(LEGAL_ENTITY_STATUSES)
  status?: (typeof LEGAL_ENTITY_STATUSES)[number];

  @IsOptional()
  @IsString()
  contractNumber?: string;

  @IsOptional()
  @IsDateString()
  contractDate?: string;
}
