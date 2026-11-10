import { Body, Controller, Get, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { FinanceService } from './finance.service.js';
import { CreatePaymentDto } from './dto/create-payment.dto.js';
import { CreateDebtAdjustmentDto } from './dto/create-debt-adjustment.dto.js';

// §75's flat resources (debts, payments, debt-adjustments).
@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class FinanceController {
  constructor(private readonly financeService: FinanceService) {}

  @Get('debts')
  @RequirePermission('finance.debt.view')
  listDebts(
    @CurrentUser() user: AuthenticatedUser,
    @Query('clientId') clientId?: string,
    @Query('regionId') regionId?: string,
    @Query('assignedManagerId') assignedManagerId?: string,
    @Query('onlyOverdue') onlyOverdue?: string,
  ) {
    return this.financeService.listDebts(user, {
      clientId,
      regionId,
      assignedManagerId,
      onlyOverdue: onlyOverdue === 'true',
    });
  }

  @Get('payments')
  @RequirePermission('finance.debt.view')
  listPayments(@CurrentUser() user: AuthenticatedUser, @Query('legalEntityId') legalEntityId?: string) {
    return this.financeService.listPayments(user, { legalEntityId });
  }

  @Post('payments')
  @RequirePermission('finance.payment.create')
  createPayment(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreatePaymentDto) {
    return this.financeService.recordPayment(user, dto);
  }

  @Post('debt-adjustments')
  @RequirePermission('finance.debt.adjust')
  createAdjustment(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateDebtAdjustmentDto) {
    return this.financeService.recordAdjustment(user, dto);
  }
}

@Controller('legal-entities/:legalEntityId')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class LegalEntityFinanceController {
  constructor(private readonly financeService: FinanceService) {}

  @Get('debt')
  @RequirePermission('finance.debt.view')
  async getDebt(@CurrentUser() user: AuthenticatedUser, @Param('legalEntityId') legalEntityId: string) {
    const debt = await this.financeService.getDebtForUser(user, legalEntityId);
    if (!debt) throw new NotFoundException('Юридическое лицо не найдено');
    return debt;
  }

  @Get('transactions')
  @RequirePermission('finance.debt.view')
  listTransactions(@CurrentUser() user: AuthenticatedUser, @Param('legalEntityId') legalEntityId: string) {
    return this.financeService.listTransactions(user, legalEntityId);
  }
}
