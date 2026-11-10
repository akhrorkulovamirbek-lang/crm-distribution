import { Module } from '@nestjs/common';
import { CreditLimitsController } from './credit-limits.controller.js';
import { LegalEntityCreditLimitsController } from './legal-entity-credit-limits.controller.js';
import { CreditLimitsService } from './credit-limits.service.js';

@Module({
  controllers: [CreditLimitsController, LegalEntityCreditLimitsController],
  providers: [CreditLimitsService],
  exports: [CreditLimitsService],
})
export class CreditLimitsModule {}
