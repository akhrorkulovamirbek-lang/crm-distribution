import { IsIn, IsNotEmpty, IsNumber, IsOptional, IsString, MaxLength, NotEquals } from 'class-validator';

export const BONUS_OPERATION_TYPES = ['ACCRUAL', 'USE', 'ADJUSTMENT', 'WRITE_OFF', 'EXPIRATION'] as const;
export type BonusOperationType = (typeof BONUS_OPERATION_TYPES)[number];

/** §40. `quantity` is entered as a positive number for every type except ADJUSTMENT, which may
 * be negative (a correction can go either way) — the service applies the sign. */
export class CreateBonusOperationDto {
  @IsString()
  clientId: string;

  @IsOptional()
  @IsString()
  legalEntityId?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  unit: string;

  @IsIn(BONUS_OPERATION_TYPES)
  type: BonusOperationType;

  @IsNumber({ maxDecimalPlaces: 3 })
  @NotEquals(0)
  quantity: number;

  @IsOptional()
  @IsString()
  relatedOrderId?: string;

  @IsString()
  @IsNotEmpty()
  reason: string;

  @IsOptional()
  @IsString()
  comment?: string;
}
