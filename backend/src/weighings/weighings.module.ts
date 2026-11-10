import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module.js';
import { FinanceModule } from '../finance/finance.module.js';
import { CreditLimitsModule } from '../credit-limits/credit-limits.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ShipmentsModule } from '../shipments/shipments.module.js';
import { WeighingsController } from './weighings.controller.js';
import { WeighingsService } from './weighings.service.js';

@Module({
  imports: [OrdersModule, ShipmentsModule, FinanceModule, CreditLimitsModule, NotificationsModule],
  controllers: [WeighingsController],
  providers: [WeighingsService],
})
export class WeighingsModule {}
