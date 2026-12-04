import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { CashService } from './cash.service.js';
import { CashOperationDto } from './dto/cash.dto.js';

@Controller('cash')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class CashController {
  constructor(private readonly cash: CashService) {}

  @Get()
  @RequirePermission('cash.view')
  book(@CurrentUser() user: AuthenticatedUser, @Query('from') from?: string, @Query('to') to?: string) {
    return this.cash.book(user, from, to);
  }

  @Post('operations')
  @RequirePermission('cash.edit')
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CashOperationDto) {
    return this.cash.create(user, dto);
  }

  @Delete('operations/:id')
  @RequirePermission('cash.edit')
  remove(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.cash.remove(user, id);
  }
}
