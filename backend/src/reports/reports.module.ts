import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module.js';
import { StockModule } from '../stock/stock.module.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';
import { SalesStatsService } from './sales-stats.service.js';
import { DailyMonitorService } from './daily-monitor.service.js';

@Module({
  imports: [FinanceModule, StockModule],
  controllers: [ReportsController],
  providers: [ReportsService, SalesStatsService, DailyMonitorService],
  exports: [SalesStatsService, DailyMonitorService],
})
export class ReportsModule {}
