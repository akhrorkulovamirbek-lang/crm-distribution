import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { ShipmentsService } from '../shipments/shipments.service.js';
import { WeighingsService } from './weighings.service.js';
import { ArriveDto, CancelWeighingDto, CompleteWeighingDto, ReleaseWeighingDto, TareDto } from './dto/weighing.dto.js';

@Controller('weighings')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class WeighingsController {
  constructor(
    private readonly weighingsService: WeighingsService,
    private readonly shipmentsService: ShipmentsService,
  ) {}

  @Get()
  @RequirePermission('weighing.view')
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.weighingsService.list(user);
  }

  // which trucks are expected — the guard marks them, the operator sees what is coming (no prices here)
  @Get('order-lines')
  @RequirePermission('weighing.view')
  openOrderLines(@CurrentUser() user: AuthenticatedUser) {
    return this.weighingsService.openOrderLines(user);
  }

  /** The waybill of a shipment, for the operator who has no orders.view of their own. */
  @Get('waybill/:shipmentId')
  @RequirePermission('weighing.view')
  waybill(@CurrentUser() user: AuthenticatedUser, @Param('shipmentId') shipmentId: string) {
    return this.shipmentsService.waybill(user, shipmentId, true);
  }

  @Post()
  @RequirePermission('weighing.arrive')
  arrive(@CurrentUser() user: AuthenticatedUser, @Body() dto: ArriveDto) {
    return this.weighingsService.arrive(user, dto);
  }

  @Post(':id/tare')
  @RequirePermission('weighing.manage')
  tare(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: TareDto) {
    return this.weighingsService.tare(user, id, dto);
  }

  @Post(':id/complete')
  @RequirePermission('weighing.manage')
  complete(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: CompleteWeighingDto) {
    return this.weighingsService.complete(user, id, dto);
  }

  @Post(':id/release')
  @RequirePermission('weighing.release')
  release(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: ReleaseWeighingDto) {
    return this.weighingsService.release(user, id, dto);
  }

  // The guard put the wrong truck in the line — only they can take it out again.
  @Post(':id/cancel')
  @RequirePermission('weighing.arrive')
  cancel(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: CancelWeighingDto) {
    return this.weighingsService.cancel(user, id, dto);
  }
}
