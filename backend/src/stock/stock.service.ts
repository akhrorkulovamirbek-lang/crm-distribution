import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { Prisma } from '../generated/prisma/client.js';
import { StockAdjustmentDto } from './dto/stock-adjustment.dto.js';

type TxOrPrisma = Prisma.TransactionClient | PrismaService;

const WITH_RELATIONS = {
  warehouse: { select: { id: true, name: true } },
  product: { select: { id: true, sku: true, name: true, unit: true, minStock: true, kind: true } },
} as const;

function withAvailable<T extends { quantityOnHand: Prisma.Decimal; quantityReserved: Prisma.Decimal }>(stock: T) {
  return { ...stock, quantityAvailable: stock.quantityOnHand.sub(stock.quantityReserved) };
}

@Injectable()
export class StockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listStocks(user: AuthenticatedUser, filters: { warehouseId?: string; productId?: string }) {
    const stocks = await this.prisma.stock.findMany({
      where: {
        warehouse: { organizationId: user.organizationId },
        ...(filters.warehouseId ? { warehouseId: filters.warehouseId } : {}),
        ...(filters.productId ? { productId: filters.productId } : {}),
      },
      include: WITH_RELATIONS,
      orderBy: { updatedAt: 'desc' },
    });
    return stocks.map(withAvailable);
  }

  listMovements(user: AuthenticatedUser, filters: { warehouseId?: string; productId?: string }) {
    return this.prisma.stockMovement.findMany({
      where: {
        warehouse: { organizationId: user.organizationId },
        ...(filters.warehouseId ? { warehouseId: filters.warehouseId } : {}),
        ...(filters.productId ? { productId: filters.productId } : {}),
      },
      include: WITH_RELATIONS,
      orderBy: { createdAt: 'desc' },
    });
  }

  async adjust(user: AuthenticatedUser, dto: StockAdjustmentDto) {
    if ((dto.type === 'INITIAL' || dto.type === 'RECEIPT') && dto.quantity <= 0) {
      throw new BadRequestException(`${dto.type} должен быть положительным`);
    }
    if ((dto.type === 'WRITE_OFF' || dto.type === 'PRODUCTION_USE') && dto.quantity >= 0) {
      throw new BadRequestException('Списание должно быть отрицательным');
    }

    const warehouse = await this.prisma.warehouse.findFirst({
      where: { id: dto.warehouseId, organizationId: user.organizationId },
    });
    if (!warehouse) throw new BadRequestException('Склад не найден');

    const product = await this.prisma.product.findFirst({
      where: { id: dto.productId, organizationId: user.organizationId },
    });
    if (!product) throw new BadRequestException('Товар не найден');

    const result = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.stock.findUnique({
        where: { warehouseId_productId: { warehouseId: dto.warehouseId, productId: dto.productId } },
      });
      const currentOnHand = existing?.quantityOnHand ?? new Prisma.Decimal(0);
      const nextOnHand = currentOnHand.add(dto.quantity);
      if (nextOnHand.isNegative()) {
        throw new BadRequestException('Операция приведёт к отрицательному остатку');
      }

      const stock = await tx.stock.upsert({
        where: { warehouseId_productId: { warehouseId: dto.warehouseId, productId: dto.productId } },
        create: { warehouseId: dto.warehouseId, productId: dto.productId, quantityOnHand: dto.quantity },
        update: { quantityOnHand: nextOnHand },
        include: WITH_RELATIONS,
      });

      const movement = await tx.stockMovement.create({
        data: {
          warehouseId: dto.warehouseId,
          productId: dto.productId,
          type: dto.type,
          quantity: dto.quantity,
          comment: dto.comment,
          createdByUserId: user.id,
        },
      });

      return { stock, movement };
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: dto.type,
      resource: 'StockMovement',
      resourceId: result.movement.id,
      after: result.movement,
    });

    return withAvailable(result.stock);
  }

  /** For use inside another service's own transaction (e.g. OrdersService.confirm). */
  async getAvailable(tx: TxOrPrisma, warehouseId: string, productId: string): Promise<Prisma.Decimal> {
    const stock = await tx.stock.findUnique({ where: { warehouseId_productId: { warehouseId, productId } } });
    if (!stock) return new Prisma.Decimal(0);
    return stock.quantityOnHand.sub(stock.quantityReserved);
  }

  /** §25: confirming an order reserves quantity; throws if not enough is available. */
  async reserve(tx: TxOrPrisma, warehouseId: string, productId: string, quantity: Prisma.Decimal): Promise<void> {
    const available = await this.getAvailable(tx, warehouseId, productId);
    if (available.lessThan(quantity)) {
      throw new BadRequestException(`Недостаточно остатка для резервирования (доступно: ${available.toString()})`);
    }
    await tx.stock.update({
      where: { warehouseId_productId: { warehouseId, productId } },
      data: { quantityReserved: { increment: quantity } },
    });
  }

  /** §25: cancelling an order releases its reservation. */
  async release(tx: TxOrPrisma, warehouseId: string, productId: string, quantity: Prisma.Decimal): Promise<void> {
    const stock = await tx.stock.findUnique({ where: { warehouseId_productId: { warehouseId, productId } } });
    if (!stock) return;
    const nextReserved = Prisma.Decimal.max(0, stock.quantityReserved.sub(quantity));
    await tx.stock.update({
      where: { warehouseId_productId: { warehouseId, productId } },
      data: { quantityReserved: nextReserved },
    });
  }

  /** §27 effects 1+2: a shipment draws from stock the order already reserved — both
   * quantityOnHand and quantityReserved drop by the same amount. Also logs a SHIPMENT
   * StockMovement (§20's own list names this type) for the append-only history. */
  async ship(
    tx: TxOrPrisma,
    warehouseId: string,
    productId: string,
    quantity: Prisma.Decimal,
    createdByUserId: string,
  ): Promise<void> {
    const nextReserved = Prisma.Decimal.max(0, (await this.getReserved(tx, warehouseId, productId)).sub(quantity));
    await tx.stock.update({
      where: { warehouseId_productId: { warehouseId, productId } },
      data: { quantityOnHand: { decrement: quantity }, quantityReserved: nextReserved },
    });
    await tx.stockMovement.create({
      data: { warehouseId, productId, type: 'SHIPMENT', quantity: quantity.negated(), createdByUserId },
    });
  }

  private async getReserved(tx: TxOrPrisma, warehouseId: string, productId: string): Promise<Prisma.Decimal> {
    const stock = await tx.stock.findUnique({ where: { warehouseId_productId: { warehouseId, productId } } });
    return stock?.quantityReserved ?? new Prisma.Decimal(0);
  }
}
