import { IsDateString, IsOptional, IsString } from 'class-validator';

export class CreateLegalEntityDto {
  @IsString()
  name: string;

  @IsString()
  inn: string;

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
  @IsString()
  contractNumber?: string;

  @IsOptional()
  @IsDateString()
  contractDate?: string;
}
