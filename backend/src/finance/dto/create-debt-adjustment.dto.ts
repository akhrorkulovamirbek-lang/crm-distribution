import { IsNotEmpty, IsNumber, IsString } from 'class-validator';

export class CreateDebtAdjustmentDto {
  @IsString()
  legalEntityId: string;

  // Signed per §32 ("ошибка исправляется обратной операцией") — positive increases debt,
  // negative decreases it.
  @IsNumber()
  @IsNotEmpty()
  amount: number;

  @IsString()
  comment: string;
}
