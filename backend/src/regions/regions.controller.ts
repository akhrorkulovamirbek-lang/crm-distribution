import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateRegionDto } from './dto/create-region.dto.js';

@Controller('regions')
@UseGuards(JwtAuthGuard)
export class RegionsController {
  constructor(private readonly prisma: PrismaService) {}

  // Any authenticated user can list regions — needed to populate forms (user/client creation, etc).
  @Get()
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.prisma.region.findMany({
      where: { organizationId: user.organizationId },
      orderBy: { name: 'asc' },
    });
  }

  @Post()
  @UseGuards(PermissionsGuard)
  @RequirePermission('system.settings')
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateRegionDto) {
    return this.prisma.region.create({
      data: { organizationId: user.organizationId, name: dto.name },
    });
  }
}
