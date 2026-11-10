import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module.js';
import { TelegramModule } from '../telegram/telegram.module.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { OverdueDebtReminderService } from './overdue-debt-reminder.service.js';

@Module({
  imports: [FinanceModule, TelegramModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, OverdueDebtReminderService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
