import { BadRequestException, ForbiddenException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { allowedProductUnit } from '../common/units.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import { UpdateProductDto } from './dto/update-product.dto.js';
import { CreateProductPriceDto } from './dto/create-product-price.dto.js';

const CURRENT_PRICE = { prices: { orderBy: { effectiveFrom: 'desc' as const }, take: 1 } };

export interface ProductFilters {
  status?: string;
  /** FINISHED or RAW */
  kind?: string;
  category?: string;
  search?: string;
}

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  findAll(user: AuthenticatedUser, filters: ProductFilters) {
    return this.prisma.product.findMany({
      where: {
        organizationId: user.organizationId,
        ...(filters.status ? { status: filters.status as never } : {}),
        ...(filters.kind === 'FINISHED' || filters.kind === 'RAW' ? { kind: filters.kind } : {}),
        ...(filters.category ? { category: filters.category } : {}),
        ...(filters.search
          ? {
              OR: [
                { name: { contains: filters.search, mode: 'insensitive' as const } },
                { sku: { contains: filters.search, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      },
      include: CURRENT_PRICE,
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(user: AuthenticatedUser, id: string) {
    const product = await this.prisma.product.findFirst({
      where: { id, organizationId: user.organizationId },
      include: CURRENT_PRICE,
    });
    if (!product) throw new NotFoundException('Товар не найден');
    return product;
  }

  async create(user: AuthenticatedUser, dto: CreateProductDto) {
    const existing = await this.prisma.product.findFirst({
      where: { organizationId: user.organizationId, sku: dto.sku },
    });
    if (existing) throw new ConflictException('SKU уже используется');

    // Setting the first price along with the product is still setting a price.
    if (dto.price !== undefined && !('products.price.edit' in user.permissionScopes)) {
      throw new ForbiddenException('Цену товара может задать только тот, у кого есть право «Изменение цен»');
    }
    const unit = this.checkUnit(dto.kind ?? 'FINISHED', dto.unit);
    const product = await this.prisma.$transaction(async (tx) => {
      const created = await tx.product.create({
        data: {
          organizationId: user.organizationId,
          sku: dto.sku,
          name: dto.name,
          unit,
          kind: dto.kind ?? 'FINISHED',
          category: dto.category,
          description: dto.description,
          barcode: dto.barcode,
          costPrice: dto.costPrice,
          minOrderQty: dto.minOrderQty,
          minStock: dto.minStock,
          leadTimeDays: dto.leadTimeDays,
        },
      });

      if (dto.price !== undefined && dto.kind !== 'RAW') {
        await tx.productPrice.create({
          data: { productId: created.id, price: dto.price, createdByUserId: user.id },
        });
      }

      return tx.product.findUniqueOrThrow({ where: { id: created.id }, include: CURRENT_PRICE });
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'CREATE',
      resource: 'Product',
      resourceId: product.id,
      after: product,
    });

    return product;
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateProductDto) {
    // себестоимость decides the profit figure — management's, like the price
    if (dto.costPrice !== undefined && !('products.price.edit' in user.permissionScopes)) {
      throw new ForbiddenException('Себестоимость может менять только тот, у кого есть право «Изменение цен»');
    }
    const before = await this.findOne(user, id);
    const data = dto.unit !== undefined ? { ...dto, unit: this.checkUnit(before.kind, dto.unit) } : dto;
    const product = await this.prisma.product.update({
      where: { id },
      data,
      include: CURRENT_PRICE,
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'UPDATE',
      resource: 'Product',
      resourceId: product.id,
      before,
      after: product,
    });

    return product;
  }

  private checkUnit(kind: 'FINISHED' | 'RAW', unit: string): string {
    const allowed = allowedProductUnit(kind, unit);
    if (!allowed) {
      throw new BadRequestException(
        kind === 'RAW'
          ? 'Сырьё ведётся в тоннах, а мешки — в штуках'
          : 'Готовая продукция ведётся только в тоннах (мешок 50 кг = 0,05 т)',
      );
    }
    return allowed;
  }

  async getPrices(user: AuthenticatedUser, productId: string) {
    await this.findOne(user, productId); // tenant check
    return this.prisma.productPrice.findMany({
      where: { productId },
      orderBy: { effectiveFrom: 'desc' },
    });
  }

  /** Себестоимость of one unit — what the profit on the dashboard is counted against. */
  async setCostPrice(user: AuthenticatedUser, id: string, costPrice: number | null) {
    const before = await this.findOne(user, id);
    const product = await this.prisma.product.update({ where: { id }, data: { costPrice }, include: CURRENT_PRICE });
    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'UPDATE',
      resource: 'Product',
      resourceId: id,
      before: { costPrice: before.costPrice },
      after: { costPrice: product.costPrice },
    });
    return product;
  }

  async addPrice(user: AuthenticatedUser, productId: string, dto: CreateProductPriceDto) {
    await this.findOne(user, productId); // tenant check

    const price = await this.prisma.productPrice.create({
      data: { productId, price: dto.price, createdByUserId: user.id },
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'CREATE',
      resource: 'ProductPrice',
      resourceId: price.id,
      after: price,
    });

    return price;
  }
}
