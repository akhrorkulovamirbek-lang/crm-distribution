import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Controller('organizations')
@UseGuards(JwtAuthGuard)
export class OrganizationsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('me')
  findMine(@CurrentUser() user: AuthenticatedUser) {
    return this.prisma.organization.findUnique({ where: { id: user.organizationId } });
  }
}
