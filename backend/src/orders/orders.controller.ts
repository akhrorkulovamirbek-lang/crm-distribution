import { HttpCode, Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { OrdersService } from './orders.service.js';
import { SetVehicleDto } from './dto/set-vehicle.dto.js';
import { UpdateOrderDetailsDto } from './dto/update-order-details.dto.js';
import { CreateOrderDto } from './dto/create-order.dto.js';
import { UpdateOrderDto } from './dto/update-order.dto.js';
import { RequestEditDto } from './dto/request-edit.dto.js';
import { CancelOrderDto } from './dto/cancel-order.dto.js';
import { CreditPreviewDto } from './dto/credit-preview.dto.js';

@Controller('orders')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Get()
  @RequirePermission('orders.view')
  findAll(@CurrentUser() user: AuthenticatedUser, @Query('status') status?: string, @Query('clientId') clientId?: string) {
    return this.ordersService.findAll(user, { status, clientId });
  }

  // Declared before ':id' so "vehicles" is not read as an order id.
  @Get('vehicles')
  @RequirePermission('orders.view')
  clientVehicles(@CurrentUser() user: AuthenticatedUser, @Query('clientId') clientId: string) {
    return this.ordersService.clientVehicles(user, clientId);
  }

  @Get(':id')
  @RequirePermission('orders.view')
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.ordersService.findOne(user, id);
  }

  @Post()
  @RequirePermission('orders.create')
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateOrderDto) {
    return this.ordersService.create(user, dto);
  }

  /** Changes nothing — answers "would this order fit the credit limit?" for the order form. */
  @Post('credit-preview')
  @HttpCode(200)
  @RequirePermission('orders.create')
  previewCredit(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreditPreviewDto) {
    return this.ordersService.previewCredit(user, dto);
  }

  @Patch(':id')
  @RequirePermission('orders.edit')
  update(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: UpdateOrderDto) {
    return this.ordersService.update(user, id, dto);
  }

  @Patch(':id/details')
  @RequirePermission('orders.edit')
  updateDetails(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: UpdateOrderDetailsDto) {
    return this.ordersService.updateDetails(user, id, dto);
  }

  @Patch(':id/vehicle')
  @RequirePermission('orders.edit')
  setVehicle(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: SetVehicleDto) {
    return this.ordersService.setVehicle(user, id, dto.vehicleNumber);
  }

  @Post(':id/confirm')
  @RequirePermission('orders.confirm')
  confirm(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.ordersService.confirm(user, id);
  }

  @Post(':id/cancel')
  @RequirePermission('orders.cancel')
  cancel(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: CancelOrderDto) {
    return this.ordersService.cancel(user, id, dto);
  }

  @Post(':id/request-edit')
  @RequirePermission('orders.edit')
  requestEdit(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: RequestEditDto) {
    return this.ordersService.requestEdit(user, id, dto);
  }
}
