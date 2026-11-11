import { IsDateString, IsIn, IsNumber, IsOptional, IsPositive, IsString, MaxLength, MinLength } from 'class-validator';

const METHODS = ['CASH', 'TRANSFER'] as const;

export class CreateSupplierDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  inn?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  supplies?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

export class UpdateSupplierDto extends CreateSupplierDto {
  @IsOptional()
  declare name: string;
}

/** Raw material received from the supplier — what we now owe them. With `productId` (an item of
 * сырьё) and `warehouseId`, the quantity also goes into that warehouse's stock. */
export class PurchaseDto {
  @IsOptional()
  @IsString()
  productId?: string;

  @IsOptional()
  @IsString()
  warehouseId?: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  amount: number;

  @IsOptional()
  @IsDateString()
  date?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  material?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  quantity?: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  unit?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

/** Money we paid the supplier. */
export class SupplierPaymentDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  amount: number;

  @IsIn(METHODS)
  method: (typeof METHODS)[number];

  @IsOptional()
  @IsDateString()
  date?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

/** A correction of the supplier balance: + we owe more, − we owe less. The reason is required. */
export class SupplierAdjustmentDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  amount: number;

  @IsOptional()
  @IsDateString()
  date?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  comment: string;
}

export class CreateExpenseDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  category: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  amount: number;

  @IsIn(METHODS)
  method: (typeof METHODS)[number];

  @IsOptional()
  @IsDateString()
  date?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

/** Paying a supplier with our own product (цемент): it leaves the warehouse and the debt to the
 * supplier goes down by quantity × price. No money moves. */
export class SupplierGoodsPaymentDto {
  @IsString()
  productId: string;

  @IsString()
  warehouseId: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  quantity: number;

  /** Price per unit agreed with the supplier. */
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  price: number;

  @IsOptional()
  @IsDateString()
  date?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}
