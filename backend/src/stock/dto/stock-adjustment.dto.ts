import { IsIn, IsNotEmpty, IsNumber, IsOptional, IsString } from 'class-validator';

const MOVEMENT_TYPES = ['INITIAL', 'RECEIPT', 'ADJUSTMENT', 'WRITE_OFF', 'PRODUCTION_USE'] as const;

export class StockAdjustmentDto {
  @IsString()
  warehouseId: string;

  @IsString()
  productId: string;

  // SHIPMENT is excluded here — it's written by the Orders/Shipments flow (Sprint 8), not
  // entered manually through this endpoint.
  @IsIn(MOVEMENT_TYPES)
  type: (typeof MOVEMENT_TYPES)[number];

  // Signed per §20 (e.g. a correction can be + or -). INITIAL/RECEIPT must be positive and
  // WRITE_OFF must be negative — enforced in the service, not here, since it depends on type.
  @IsNumber()
  @IsNotEmpty()
  quantity: number;

  @IsOptional()
  @IsString()
  comment?: string;
}
