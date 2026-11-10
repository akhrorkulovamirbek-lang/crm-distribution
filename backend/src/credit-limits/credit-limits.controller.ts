import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { CreditLimitsService } from './credit-limits.service.js';

@Controller('credit-limits')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class CreditLimitsController {
  constructor(private readonly creditLimitsService: CreditLimitsService) {}

  @Get()
  @RequirePermission('finance.debt.view')
  findAll(@CurrentUser() user: AuthenticatedUser, @Query('legalEntityId') legalEntityId?: string) {
    return this.creditLimitsService.findAll(user, { legalEntityId });
  }
}
