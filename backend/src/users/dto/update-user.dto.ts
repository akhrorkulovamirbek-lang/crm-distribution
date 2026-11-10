import { IsEnum, IsOptional, IsString, MinLength } from 'class-validator';

export class UpdateUserDto {
  @IsOptional()
  @IsString()
  fullName?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  /** `null` removes the region / the role. */
  @IsOptional()
  @IsString()
  regionId?: string | null;

  @IsOptional()
  @IsString()
  roleId?: string | null;

  @IsOptional()
  @IsEnum(['ACTIVE', 'BLOCKED', 'ARCHIVED'])
  status?: 'ACTIVE' | 'BLOCKED' | 'ARCHIVED';

  /** An administrator setting a new password for the user (§63). Signs the user out everywhere. */
  @IsOptional()
  @IsString()
  @MinLength(8)
  password?: string;
}
