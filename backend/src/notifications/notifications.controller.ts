import { Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { NotificationsService } from './notifications.service.js';
import { OverdueDebtReminderService } from './overdue-debt-reminder.service.js';

/** No permission code: every signed-in user can read and dismiss their own notifications. */
@Controller('notifications')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class NotificationsController {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly overdueReminders: OverdueDebtReminderService,
  ) {}

  /** Runs the daily overdue-debt check right now, for this organization — for an administrator
   * who doesn't want to wait until the morning (and for testing). Safe to repeat: nobody is told
   * about the same legal entity twice within a week. */
  @Post('overdue-check')
  @RequirePermission('system.settings')
  runOverdueCheck(@CurrentUser() user: AuthenticatedUser) {
    return this.overdueReminders.run(user.organizationId);
  }

  @Get()
  findAll(@CurrentUser() user: AuthenticatedUser, @Query('isRead') isRead?: string) {
    return this.notificationsService.findAll(user, {
      isRead: isRead === undefined ? undefined : isRead === 'true',
    });
  }

  @Get('unread-count')
  async unreadCount(@CurrentUser() user: AuthenticatedUser) {
    return { count: await this.notificationsService.countUnread(user) };
  }

  @Post('read-all')
  markAllRead(@CurrentUser() user: AuthenticatedUser) {
    return this.notificationsService.markAllRead(user);
  }

  @Patch(':id/read')
  markRead(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.notificationsService.markRead(user, id);
  }
}
