import { Body, Controller, Get, Param, Patch, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { LegalEntitiesService } from './legal-entities.service.js';
import { UpdateLegalEntityDto } from './dto/update-legal-entity.dto.js';

@Controller('legal-entities')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class LegalEntitiesController {
  constructor(private readonly legalEntitiesService: LegalEntitiesService) {}

  @Get(':id')
  @RequirePermission('clients.view')
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.legalEntitiesService.findOne(user, id);
  }

  @Patch(':id')
  @RequirePermission('clients.edit')
  update(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: UpdateLegalEntityDto) {
    return this.legalEntitiesService.update(user, id, dto);
  }
}
