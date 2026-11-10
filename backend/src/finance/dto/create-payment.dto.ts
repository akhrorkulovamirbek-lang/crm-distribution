import { IsDateString, IsNumber, IsOptional, IsPositive, IsString } from 'class-validator';

export class CreatePaymentDto {
  @IsString()
  legalEntityId: string;

  @IsNumber()
  @IsPositive()
  amount: number;

  @IsString()
  method: string;

  @IsOptional()
  @IsDateString()
  paymentDate?: string;

  @IsOptional()
  @IsString()
  comment?: string;
}
