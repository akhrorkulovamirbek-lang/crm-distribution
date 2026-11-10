import { IsEnum, IsIn, IsOptional } from 'class-validator';
import { PERMISSION_CODES } from '../../permissions/permission-catalog.js';

export enum PermissionScopeDto {
  OWN = 'OWN',
  REGION = 'REGION',
  BUSINESS_UNIT = 'BUSINESS_UNIT',
  COMPANY = 'COMPANY',
}

export class PermissionAssignmentDto {
  @IsIn(PERMISSION_CODES)
  code: string;

  @IsOptional()
  @IsEnum(PermissionScopeDto)
  scope?: PermissionScopeDto;
}
