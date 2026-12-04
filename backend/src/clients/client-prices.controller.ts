import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { ClientTermsService } from './client-terms.service.js';
import { BulkClientPriceDto, DayClientPricesDto } from './dto/client-terms.dto.js';

/** Client (dealer) prices by period, for the Цены screen and the quick actions. */
@Controller('client-prices')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class ClientPricesController {
  constructor(private readonly terms: ClientTermsService) {}

  @Get()
  @RequirePermission('clients.view')
  list(@CurrentUser() user: AuthenticatedUser, @Query('clientId') clientId?: string, @Query('productId') productId?: string) {
    return this.terms.periods(user, { clientId, productId });
  }

  /** The day's price table — clients × products with the price in force now. */
  @Get('today')
  @RequirePermission('products.price.edit')
  dayTable(@CurrentUser() user: AuthenticatedUser) {
    return this.terms.dayTable(user);
  }

  @Post('today')
  @RequirePermission('products.price.edit')
  setDay(@CurrentUser() user: AuthenticatedUser, @Body() dto: DayClientPricesDto) {
    return this.terms.setDay(user, dto);
  }

  @Post()
  @RequirePermission('products.price.edit')
  setBulk(@CurrentUser() user: AuthenticatedUser, @Body() dto: BulkClientPriceDto) {
    return this.terms.setBulk(user, dto);
  }

  @Delete(':id')
  @RequirePermission('products.price.edit')
  remove(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.terms.deletePeriod(user, id);
  }
}
