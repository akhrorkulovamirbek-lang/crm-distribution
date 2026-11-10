import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { ShipmentsService } from './shipments.service.js';
import { CreateShipmentDto } from './dto/create-shipment.dto.js';

@Controller('orders/:orderId/shipments')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class OrderShipmentsController {
  constructor(private readonly shipmentsService: ShipmentsService) {}

  @Get()
  @RequirePermission('orders.view')
  findAll(@CurrentUser() user: AuthenticatedUser, @Param('orderId') orderId: string) {
    return this.shipmentsService.findAllForOrder(user, orderId);
  }

  // Recording a shipment moves real stock and creates debt — same gate as other order-progressing
  // actions (orders.edit); there's no separate "Отгрузки" permission category in §11.
  @Post()
  @RequirePermission('orders.edit')
  create(@CurrentUser() user: AuthenticatedUser, @Param('orderId') orderId: string, @Body() dto: CreateShipmentDto) {
    return this.shipmentsService.create(user, orderId, dto);
  }
}
