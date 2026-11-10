import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { OutletsService } from './outlets.service.js';
import { CreateOutletDto } from './dto/create-outlet.dto.js';
import { UpdateOutletDto } from './dto/update-outlet.dto.js';

@Controller('outlets')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class OutletsController {
  constructor(private readonly outletsService: OutletsService) {}

  @Get()
  @RequirePermission('clients.view')
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('clientId') clientId?: string,
    @Query('regionId') regionId?: string,
    @Query('status') status?: string,
  ) {
    return this.outletsService.findAll(user, { clientId, regionId, status });
  }

  @Get(':id')
  @RequirePermission('clients.view')
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.outletsService.findOne(user, id);
  }

  @Post()
  @RequirePermission('clients.edit')
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateOutletDto) {
    return this.outletsService.create(user, dto);
  }

  @Patch(':id')
  @RequirePermission('clients.edit')
  update(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: UpdateOutletDto) {
    return this.outletsService.update(user, id, dto);
  }
}
