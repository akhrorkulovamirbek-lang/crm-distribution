import { IsIn, IsNumber, IsOptional, IsPositive, IsString, Matches, MaxLength } from 'class-validator';

const ACCOUNTS = ['CASH', 'BANK'] as const;

export class CashOperationDto {
  @IsIn(['OPENING', 'TRANSFER', 'INCOME'])
  type: 'OPENING' | 'TRANSFER' | 'INCOME';

  /** Where the money is (for a transfer — where it leaves from). */
  @IsIn(ACCOUNTS)
  account: (typeof ACCOUNTS)[number];

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  amount: number;

  /** YYYY-MM-DD; omitted — now. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}
