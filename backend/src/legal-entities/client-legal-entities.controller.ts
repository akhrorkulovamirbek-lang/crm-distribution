import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { LegalEntitiesService } from './legal-entities.service.js';
import { CreateLegalEntityDto } from './dto/create-legal-entity.dto.js';

@Controller('clients/:clientId/legal-entities')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class ClientLegalEntitiesController {
  constructor(private readonly legalEntitiesService: LegalEntitiesService) {}

  @Get()
  @RequirePermission('clients.view')
  findAll(@CurrentUser() user: AuthenticatedUser, @Param('clientId') clientId: string) {
    return this.legalEntitiesService.findAllForClient(user, clientId);
  }

  @Post()
  @RequirePermission('clients.edit')
  create(@CurrentUser() user: AuthenticatedUser, @Param('clientId') clientId: string, @Body() dto: CreateLegalEntityDto) {
    return this.legalEntitiesService.create(user, clientId, dto);
  }
}
