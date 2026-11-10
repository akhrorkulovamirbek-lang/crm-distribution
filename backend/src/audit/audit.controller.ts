import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { AuditService } from './audit.service.js';

@Controller('audit-log')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @RequirePermission('system.audit')
  list(@CurrentUser() user: AuthenticatedUser, @Query('resource') resource?: string, @Query('limit') limit?: string) {
    return this.auditService.list(user.organizationId, {
      resource,
      limit: limit ? Number(limit) : undefined,
    });
  }
}
