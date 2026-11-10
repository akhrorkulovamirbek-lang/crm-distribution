import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { DashboardService } from './dashboard.service.js';

/** No permission code of its own: each block inside is gated by the permission of the screen it
 * summarises (see DashboardService). */
@Controller('dashboard')
@UseGuards(JwtAuthGuard)
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  /** Money and tonnes for a period: `?from=&to=` (default: this month). */
  @Get('overview')
  overview(@CurrentUser() user: AuthenticatedUser, @Query('from') from?: string, @Query('to') to?: string) {
    return this.dashboardService.overview(user, from, to);
  }

  @Get()
  get(@CurrentUser() user: AuthenticatedUser) {
    return this.dashboardService.get(user);
  }
}
