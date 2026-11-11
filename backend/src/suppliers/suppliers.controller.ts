import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { SuppliersService } from './suppliers.service.js';
import { CreateExpenseDto, CreateSupplierDto, PurchaseDto, SupplierAdjustmentDto, SupplierGoodsPaymentDto, SupplierPaymentDto, UpdateSupplierDto } from './dto/supplier.dto.js';

@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class SuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get('suppliers')
  @RequirePermission('suppliers.view')
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.suppliers.list(user);
  }

  @Post('suppliers')
  @RequirePermission('suppliers.edit')
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateSupplierDto) {
    return this.suppliers.create(user, dto);
  }

  @Get('suppliers/by-product/:productId')
  @RequirePermission('suppliers.view')
  byProduct(@CurrentUser() user: AuthenticatedUser, @Param('productId') productId: string) {
    return this.suppliers.byProduct(user, productId);
  }

  @Post('suppliers/:id/goods-payments')
  @RequirePermission('suppliers.edit')
  payWithGoods(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: SupplierGoodsPaymentDto) {
    return this.suppliers.payWithGoods(user, id, dto);
  }

  @Patch('suppliers/:id')
  @RequirePermission('suppliers.edit')
  update(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: UpdateSupplierDto) {
    return this.suppliers.update(user, id, dto);
  }

  @Get('suppliers/:id/transactions')
  @RequirePermission('suppliers.view')
  transactions(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.suppliers.transactions(user, id);
  }

  @Post('suppliers/:id/purchases')
  @RequirePermission('suppliers.edit')
  purchase(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: PurchaseDto) {
    return this.suppliers.purchase(user, id, dto);
  }

  @Post('suppliers/:id/payments')
  @RequirePermission('suppliers.edit')
  pay(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: SupplierPaymentDto) {
    return this.suppliers.pay(user, id, dto);
  }

  @Post('suppliers/:id/adjustments')
  @RequirePermission('suppliers.edit')
  adjust(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: SupplierAdjustmentDto) {
    return this.suppliers.adjust(user, id, dto);
  }

  @Get('expenses')
  @RequirePermission('suppliers.view')
  expenses(@CurrentUser() user: AuthenticatedUser, @Query('from') from?: string, @Query('to') to?: string) {
    return this.suppliers.listExpenses(user, from, to);
  }

  @Get('expenses/categories')
  @RequirePermission('suppliers.edit')
  categories(@CurrentUser() user: AuthenticatedUser) {
    return this.suppliers.expenseCategories(user);
  }

  @Post('expenses')
  @RequirePermission('suppliers.edit')
  createExpense(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateExpenseDto) {
    return this.suppliers.createExpense(user, dto);
  }
}
