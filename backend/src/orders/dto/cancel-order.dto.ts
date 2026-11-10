import { IsOptional, IsString } from 'class-validator';

export class CancelOrderDto {
  // Required only when cancelling a CONFIRMED order — it becomes the Approval's reason (§36).
  @IsOptional()
  @IsString()
  reason?: string;
}
