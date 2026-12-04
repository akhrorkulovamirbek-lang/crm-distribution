import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module.js';
import { ClientsController } from './clients.controller.js';
import { ClientsService } from './clients.service.js';
import { ClientsOverviewService } from './clients-overview.service.js';
import { ClientTermsService } from './client-terms.service.js';
import { ClientPricesController } from './client-prices.controller.js';

@Module({
  imports: [FinanceModule],
  controllers: [ClientsController, ClientPricesController],
  providers: [ClientsService, ClientsOverviewService, ClientTermsService],
  exports: [ClientsService, ClientTermsService],
})
export class ClientsModule {}
