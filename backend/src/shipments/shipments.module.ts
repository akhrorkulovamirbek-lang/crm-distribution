import { Module } from '@nestjs/common';
import { StockModule } from '../stock/stock.module.js';
import { FinanceModule } from '../finance/finance.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { OrderShipmentsController } from './order-shipments.controller.js';
import { ShipmentsController } from './shipments.controller.js';
import { ShipmentsService } from './shipments.service.js';

@Module({
  imports: [StockModule, FinanceModule, OrdersModule],
  controllers: [OrderShipmentsController, ShipmentsController],
  providers: [ShipmentsService],
  exports: [ShipmentsService],
})
export class ShipmentsModule {}
