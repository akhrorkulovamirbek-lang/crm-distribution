import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { CreditLimitsService } from './credit-limits.service.js';
import { CreateCreditLimitDto } from './dto/create-credit-limit.dto.js';

@Controller('legal-entities/:legalEntityId')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class LegalEntityCreditLimitsController {
  constructor(private readonly creditLimitsService: CreditLimitsService) {}

  @Get('credit-limit')
  @RequirePermission('finance.debt.view')
  getCurrent(@CurrentUser() user: AuthenticatedUser, @Param('legalEntityId') legalEntityId: string) {
    return this.creditLimitsService.getCurrent(user, legalEntityId);
  }

  // §34: setting a credit limit is restricted to whoever holds finance.credit_limit.edit
  // (e.g. Руководитель/Коммерческий директор) — enforced via granted permissions, not role name.
  @Post('credit-limits')
  @RequirePermission('finance.credit_limit.edit')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('legalEntityId') legalEntityId: string,
    @Body() dto: CreateCreditLimitDto,
  ) {
    return this.creditLimitsService.create(user, legalEntityId, dto);
  }
}
