import { Body, Controller, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { ClientsService } from './clients.service.js';
import { ClientsOverviewService, type ClientOverviewQuery } from './clients-overview.service.js';
import { CreateClientDto } from './dto/create-client.dto.js';
import { UpdateClientDto } from './dto/update-client.dto.js';
import { ClientTermsService } from './client-terms.service.js';
import { SetClientPriceDto, SetSalesPlanDto } from './dto/client-terms.dto.js';

@Controller('clients')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class ClientsController {
  constructor(
    private readonly clientsService: ClientsService,
    private readonly overviewService: ClientsOverviewService,
    private readonly terms: ClientTermsService,
  ) {}

  /** The list screen: one page of clients with debt, overdue amount, bonus and state.
   * (Declared before `:id`, or "overview" would be read as a client id.) */
  @Get('overview')
  @RequirePermission('clients.view')
  overview(@CurrentUser() user: AuthenticatedUser, @Query() query: ClientOverviewQuery) {
    return this.overviewService.list(user, query);
  }

  @Get()
  @RequirePermission('clients.view')
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('status') status?: string,
    @Query('regionId') regionId?: string,
    @Query('assignedManagerId') assignedManagerId?: string,
    @Query('search') search?: string,
  ) {
    return this.clientsService.findAll(user, { status, regionId, assignedManagerId, search });
  }

  @Get(':id/prices')
  @RequirePermission('clients.view')
  prices(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.terms.prices(user, id);
  }

  @Post(':id/prices')
  @RequirePermission('products.price.edit')
  setPrice(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: SetClientPriceDto) {
    return this.terms.setPrice(user, id, dto);
  }

  @Get(':id/plans')
  @RequirePermission('clients.view')
  plans(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Query('months') months?: string) {
    return this.terms.plans(user, id, months ? Number(months) || 6 : 6);
  }

  @Put(':id/plans/:month')
  @RequirePermission('clients.plan.edit')
  setPlan(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Param('month') month: string, @Body() dto: SetSalesPlanDto) {
    return this.terms.setPlan(user, id, month, dto);
  }

  @Get(':id')
  @RequirePermission('clients.view')
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.clientsService.findOne(user, id);
  }

  @Post()
  @RequirePermission('clients.create')
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateClientDto) {
    return this.clientsService.create(user, dto);
  }

  @Patch(':id')
  @RequirePermission('clients.edit')
  update(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: UpdateClientDto) {
    return this.clientsService.update(user, id, dto);
  }

  @Post(':id/archive')
  @RequirePermission('clients.archive')
  archive(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.clientsService.archive(user, id);
  }
}
