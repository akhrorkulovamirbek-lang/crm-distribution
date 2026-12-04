import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { PrismaModule } from './prisma/prisma.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { UsersModule } from './users/users.module.js';
import { OrganizationsModule } from './organizations/organizations.module.js';
import { RegionsModule } from './regions/regions.module.js';
import { RolesModule } from './roles/roles.module.js';
import { ClientsModule } from './clients/clients.module.js';
import { LegalEntitiesModule } from './legal-entities/legal-entities.module.js';
import { OutletsModule } from './outlets/outlets.module.js';
import { ProductsModule } from './products/products.module.js';
import { WarehousesModule } from './warehouses/warehouses.module.js';
import { StockModule } from './stock/stock.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { CreditLimitsModule } from './credit-limits/credit-limits.module.js';
import { ApprovalsModule } from './approvals/approvals.module.js';
import { FinanceModule } from './finance/finance.module.js';
import { ShipmentsModule } from './shipments/shipments.module.js';
import { WeighingsModule } from './weighings/weighings.module.js';
import { SuppliersModule } from './suppliers/suppliers.module.js';
import { CashModule } from './cash/cash.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { BonusesModule } from './bonuses/bonuses.module.js';
import { ImportsModule } from './imports/imports.module.js';
import { ExportsModule } from './exports/exports.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { FilesModule } from './files/files.module.js';
import { SearchModule } from './search/search.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    PrismaModule,
    AuditModule,
    AuthModule,
    UsersModule,
    OrganizationsModule,
    RegionsModule,
    RolesModule,
    ClientsModule,
    LegalEntitiesModule,
    OutletsModule,
    ProductsModule,
    WarehousesModule,
    StockModule,
    CreditLimitsModule,
    FinanceModule,
    OrdersModule,
    ApprovalsModule,
    ShipmentsModule,
    WeighingsModule,
    SuppliersModule,
    CashModule,
    NotificationsModule,
    BonusesModule,
    ImportsModule,
    ExportsModule,
    ReportsModule,
    DashboardModule,
    FilesModule,
    SearchModule,
  ],
})
export class AppModule {}
