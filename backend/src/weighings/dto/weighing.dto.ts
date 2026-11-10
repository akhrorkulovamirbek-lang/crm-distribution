import { IsNumber, IsOptional, IsPositive, IsString, MaxLength, MinLength } from 'class-validator';

/** The truck has arrived and joins the parking-lot queue. */
export class ArriveDto {
  @IsString()
  orderItemId: string;

  /** Only when the order names no truck (or a different one came) — otherwise the order's. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  vehicleNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

/** First weighing: the empty truck, on the scale before loading. */
export class TareDto {
  /** Weight of the empty truck, tonnes. */
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  tareWeight: number;
}

export class CompleteWeighingDto {
  /** Weight of the loaded truck, tonnes. */
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  grossWeight: number;
}

export class CancelWeighingDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason: string;
}

export class ReleaseWeighingDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}
