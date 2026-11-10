import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { BonusesService } from './bonuses.service.js';
import { CreateBonusOperationDto } from './dto/create-bonus-operation.dto.js';

/** §77. Routes sit under three different prefixes, hence the empty controller path. */
@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class BonusesController {
  constructor(private readonly bonusesService: BonusesService) {}

  @Get('bonuses')
  @RequirePermission('bonuses.view')
  listAllBalances(@CurrentUser() user: AuthenticatedUser) {
    return this.bonusesService.listAllBalances(user);
  }

  @Get('clients/:clientId/bonuses')
  @RequirePermission('bonuses.view')
  getClientBalances(@CurrentUser() user: AuthenticatedUser, @Param('clientId') clientId: string) {
    return this.bonusesService.getClientBalances(user, clientId);
  }

  @Get('clients/:clientId/bonus-transactions')
  @RequirePermission('bonuses.view')
  listTransactions(@CurrentUser() user: AuthenticatedUser, @Param('clientId') clientId: string) {
    return this.bonusesService.listTransactions(user, clientId);
  }

  /** No @RequirePermission: which code is needed depends on the operation type in the body
   * (accrue / use / adjust / writeoff) — BonusesService.create checks it. */
  @Post('bonus-operations')
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateBonusOperationDto) {
    return this.bonusesService.create(user, dto);
  }
}
