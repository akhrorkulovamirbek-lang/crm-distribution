import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { ProductsService } from './products.service.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import { UpdateProductDto } from './dto/update-product.dto.js';
import { CreateProductPriceDto } from './dto/create-product-price.dto.js';
import { SetCostPriceDto } from './dto/set-cost-price.dto.js';

@Controller('products')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  @RequirePermission('products.view')
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('status') status?: string,
    @Query('category') category?: string,
    @Query('search') search?: string,
    @Query('kind') kind?: string,
  ) {
    return this.productsService.findAll(user, { status, category, search, kind });
  }

  @Get(':id')
  @RequirePermission('products.view')
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.productsService.findOne(user, id);
  }

  @Post()
  @RequirePermission('products.create')
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateProductDto) {
    return this.productsService.create(user, dto);
  }

  @Patch(':id')
  @RequirePermission('products.edit')
  update(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: UpdateProductDto) {
    return this.productsService.update(user, id, dto);
  }

  @Get(':id/prices')
  @RequirePermission('products.view')
  getPrices(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.productsService.getPrices(user, id);
  }

  @Post(':id/cost-price')
  @RequirePermission('products.price.edit')
  setCostPrice(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: SetCostPriceDto) {
    return this.productsService.setCostPrice(user, id, dto.costPrice ?? null);
  }

  @Post(':id/prices')
  @RequirePermission('products.price.edit')
  addPrice(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: CreateProductPriceDto) {
    return this.productsService.addPrice(user, id, dto);
  }
}
