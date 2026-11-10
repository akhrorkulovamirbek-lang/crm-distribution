import { Module } from '@nestjs/common';
import { FinanceController, LegalEntityFinanceController } from './finance.controller.js';
import { FinanceService } from './finance.service.js';

@Module({
  controllers: [FinanceController, LegalEntityFinanceController],
  providers: [FinanceService],
  exports: [FinanceService],
})
export class FinanceModule {}
