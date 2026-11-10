import { Body, Controller, Get, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { TelegramService } from './telegram.service.js';
import { UpdateTelegramEventsDto } from './dto/update-telegram-events.dto.js';

/** No permission code: every signed-in user manages their own Telegram link and nobody else's. */
@Controller('telegram')
@UseGuards(JwtAuthGuard)
export class TelegramController {
  constructor(private readonly telegramService: TelegramService) {}

  @Get('status')
  getStatus(@CurrentUser() user: AuthenticatedUser) {
    return this.telegramService.getStatus(user);
  }

  /** Issues the one-time link the user opens in Telegram to attach their chat. */
  @Post('link')
  createLink(@CurrentUser() user: AuthenticatedUser) {
    return this.telegramService.createLink(user);
  }

  @Post('unlink')
  unlink(@CurrentUser() user: AuthenticatedUser) {
    return this.telegramService.unlink(user);
  }

  @Patch('events')
  setEvents(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateTelegramEventsDto) {
    return this.telegramService.setEvents(user, dto.events);
  }

  @Post('test')
  sendTest(@CurrentUser() user: AuthenticatedUser) {
    return this.telegramService.sendTest(user);
  }
}
