import { IsString, MaxLength } from 'class-validator';

export class SetVehicleDto {
  /** Empty string clears it. */
  @IsString()
  @MaxLength(64)
  vehicleNumber: string;
}
