import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { ApprovalsService } from './approvals.service.js';
import { DecideApprovalDto } from './dto/decide-approval.dto.js';

@Controller('approvals')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class ApprovalsController {
  constructor(private readonly approvalsService: ApprovalsService) {}

  @Get()
  @RequirePermission('approvals.view')
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('status') status?: string,
    @Query('filter') filter?: 'requested' | 'to-approve',
  ) {
    return this.approvalsService.findAll(user, { status, filter });
  }

  @Get(':id')
  @RequirePermission('approvals.view')
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.approvalsService.findOne(user, id);
  }

  @Post(':id/approve')
  @RequirePermission('approvals.approve')
  approve(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: DecideApprovalDto) {
    return this.approvalsService.approve(user, id, dto);
  }

  @Post(':id/reject')
  @RequirePermission('approvals.approve')
  reject(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: DecideApprovalDto) {
    return this.approvalsService.reject(user, id, dto);
  }
}
