import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module.js';
import { LegalEntitiesModule } from '../legal-entities/legal-entities.module.js';
import { OutletsModule } from '../outlets/outlets.module.js';
import { ProductsModule } from '../products/products.module.js';
import { StockModule } from '../stock/stock.module.js';
import { FinanceModule } from '../finance/finance.module.js';
import { CreditLimitsModule } from '../credit-limits/credit-limits.module.js';
import { BonusesModule } from '../bonuses/bonuses.module.js';
import { ImportsController } from './imports.controller.js';
import { ImportsService } from './imports.service.js';
import { ImportHandlersService } from './import-handlers.service.js';

@Module({
  imports: [
    ClientsModule,
    LegalEntitiesModule,
    OutletsModule,
    ProductsModule,
    StockModule,
    FinanceModule,
    CreditLimitsModule,
    BonusesModule,
  ],
  controllers: [ImportsController],
  providers: [ImportsService, ImportHandlersService],
})
export class ImportsModule {}
