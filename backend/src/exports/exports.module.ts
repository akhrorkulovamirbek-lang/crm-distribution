import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { ProductsModule } from '../products/products.module.js';
import { StockModule } from '../stock/stock.module.js';
import { FinanceModule } from '../finance/finance.module.js';
import { BonusesModule } from '../bonuses/bonuses.module.js';
import { ApprovalsModule } from '../approvals/approvals.module.js';
import { ExportsController } from './exports.controller.js';
import { ExportsService } from './exports.service.js';

@Module({
  imports: [ClientsModule, OrdersModule, ProductsModule, StockModule, FinanceModule, BonusesModule, ApprovalsModule],
  controllers: [ExportsController],
  providers: [ExportsService],
})
export class ExportsModule {}
