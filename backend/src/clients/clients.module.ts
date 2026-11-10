import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module.js';
import { ClientsController } from './clients.controller.js';
import { ClientsService } from './clients.service.js';
import { ClientsOverviewService } from './clients-overview.service.js';

@Module({
  imports: [FinanceModule],
  controllers: [ClientsController],
  providers: [ClientsService, ClientsOverviewService],
  exports: [ClientsService],
})
export class ClientsModule {}
