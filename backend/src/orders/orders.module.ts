import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module.js';
import { StockModule } from '../stock/stock.module.js';
import { CreditLimitsModule } from '../credit-limits/credit-limits.module.js';
import { FinanceModule } from '../finance/finance.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';

@Module({
  imports: [ClientsModule, StockModule, CreditLimitsModule, FinanceModule, NotificationsModule],
  controllers: [OrdersController],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
