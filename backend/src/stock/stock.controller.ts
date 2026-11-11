import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { StockService } from './stock.service.js';
import { StockAdjustmentDto } from './dto/stock-adjustment.dto.js';

@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class StockController {
  constructor(private readonly stockService: StockService) {}

  @Get('stocks')
  @RequirePermission('warehouse.view')
  listStocks(
    @CurrentUser() user: AuthenticatedUser,
    @Query('warehouseId') warehouseId?: string,
    @Query('productId') productId?: string,
  ) {
    return this.stockService.listStocks(user, { warehouseId, productId });
  }

  @Get('warehouses/:id/stocks')
  @RequirePermission('warehouse.view')
  listStocksForWarehouse(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') warehouseId: string,
    @Query('productId') productId?: string,
  ) {
    return this.stockService.listStocks(user, { warehouseId, productId });
  }

  @Get('stock-movements')
  @RequirePermission('warehouse.view')
  listMovements(
    @CurrentUser() user: AuthenticatedUser,
    @Query('warehouseId') warehouseId?: string,
    @Query('productId') productId?: string,
  ) {
    return this.stockService.listMovements(user, { warehouseId, productId });
  }

  @Get('raw-materials/forecast')
  @RequirePermission('warehouse.view')
  rawForecast(@CurrentUser() user: AuthenticatedUser) {
    return this.stockService.rawForecast(user);
  }

  @Post('stock-adjustments')
  @RequirePermission('warehouse.stock.edit')
  adjust(@CurrentUser() user: AuthenticatedUser, @Body() dto: StockAdjustmentDto) {
    return this.stockService.adjust(user, dto);
  }
}
