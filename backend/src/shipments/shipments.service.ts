import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { StockService } from '../stock/stock.service.js';
import { FinanceService } from '../finance/finance.service.js';
import { OrdersService } from '../orders/orders.service.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { Prisma } from '../generated/prisma/client.js';
import { CreateShipmentDto } from './dto/create-shipment.dto.js';

const WITH_RELATIONS = {
  weighing: { select: { id: true, tareWeight: true, grossWeight: true, netWeight: true, tareAt: true, grossAt: true } },
  items: { include: { orderItem: { include: { product: { select: { id: true, sku: true, name: true } } } } } },
} as const;

/** Free-text fields: an empty or whitespace-only value means "not filled in". */
const clean = (value?: string) => value?.trim() || null;

@Injectable()
export class ShipmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly stock: StockService,
    private readonly finance: FinanceService,
    private readonly orders: OrdersService,
  ) {}

  async findAllForOrder(user: AuthenticatedUser, orderId: string) {
    await this.orders.findOne(user, orderId); // enforces §10 scope + tenant check
    return this.prisma.shipment.findMany({
      where: { orderId },
      include: WITH_RELATIONS,
      orderBy: { shippedAt: 'desc' },
    });
  }

  async findOne(user: AuthenticatedUser, id: string) {
    const shipment = await this.prisma.shipment.findUnique({ where: { id }, include: WITH_RELATIONS });
    if (!shipment) throw new NotFoundException('Отгрузка не найдена');
    await this.orders.findOne(user, shipment.orderId); // enforces §10 scope + tenant check
    return shipment;
  }

  /** Everything the printed waybill ("накладная") shows: the shipment, its order and the seller. */
  async waybill(user: AuthenticatedUser, id: string, viaWeighbridge = false) {
    const shipment = await this.prisma.shipment.findUnique({ where: { id }, include: WITH_RELATIONS });
    if (!shipment) throw new NotFoundException('Отгрузка не найдена');
    // The weighbridge operator prints the waybill for any order of the organization they shipped;
    // everyone else needs the order inside their own §10 scope.
    const order = viaWeighbridge
      ? await this.orders.findOneUnscoped(user.organizationId, shipment.orderId)
      : await this.orders.findOne(user, shipment.orderId);
    const organization = await this.prisma.organization.findUniqueOrThrow({
      where: { id: user.organizationId },
      select: { name: true },
    });
    // "Накладная № <заказ>-<n>": the shipment's place among the order's shipments, oldest first.
    const earlier = await this.prisma.shipment.count({ where: { orderId: order.id, shippedAt: { lt: shipment.shippedAt } } });
    return { number: `${order.orderNumber}-${earlier + 1}`, organizationName: organization.name, shipment, order };
  }

  /** §27: records the shipment, then — in one transaction — (1) decreases on-hand stock,
   * (2) decreases the reservation, (3) creates debt (§29), (4) recalculates the order's status
   * (§23: PARTIALLY_SHIPPED until every line is fully shipped, then CLOSED). */
  async create(user: AuthenticatedUser, orderId: string, dto: CreateShipmentDto) {
    const order = await this.orders.findOne(user, orderId, 'orders.edit'); // the route's permission
    return this.createForOrder(user, order, dto);
  }

  /** The shipment itself, for a caller that has already established the user may ship `order`:
   * the route above (orders.edit scope) or the weighbridge (weighing.manage). `withinTransaction`
   * runs in the same transaction, so whatever it links to the shipment lands with it or not at all. */
  async createForOrder(
    user: AuthenticatedUser,
    order: Awaited<ReturnType<OrdersService['findOne']>>,
    dto: CreateShipmentDto,
    withinTransaction?: (tx: Prisma.TransactionClient, shipmentId: string) => Promise<void>,
  ) {
    const orderId = order.id;
    if (order.status !== 'CONFIRMED' && order.status !== 'PARTIALLY_SHIPPED') {
      throw new ConflictException(`Нельзя отгрузить заказ в статусе ${order.status}`);
    }

    const alreadyShippedByItem = await this.getShippedQuantities(orderId);

    for (const input of dto.items) {
      const orderItem = order.items.find((i) => i.id === input.orderItemId);
      if (!orderItem) throw new BadRequestException(`Позиция заказа ${input.orderItemId} не найдена в этом заказе`);

      const shipped = alreadyShippedByItem.get(orderItem.id) ?? new Prisma.Decimal(0);
      const remaining = orderItem.quantity.sub(shipped);
      if (new Prisma.Decimal(input.quantity).greaterThan(remaining)) {
        throw new BadRequestException(
          `Нельзя отгрузить больше, чем осталось по позиции "${orderItem.product.name}" (осталось: ${remaining.toString()})`,
        );
      }
    }

    const { shipment, newStatus } = await this.prisma.$transaction(async (tx) => {
      const created = await tx.shipment.create({
        data: {
          orderId,
          comment: dto.comment,
          vehicleNumber: clean(dto.vehicleNumber) ?? order.vehicleNumber,
          driverName: clean(dto.driverName),
          driverPhone: clean(dto.driverPhone),
          createdByUserId: user.id,
          items: { create: dto.items.map((i) => ({ orderItemId: i.orderItemId, quantity: i.quantity })) },
        },
        include: WITH_RELATIONS,
      });

      let shipmentValue = new Prisma.Decimal(0);
      for (const item of created.items) {
        const orderItem = order.items.find((i) => i.id === item.orderItemId)!;
        await this.stock.ship(tx, order.warehouseId, orderItem.productId, item.quantity, user.id);
        shipmentValue = shipmentValue.add(orderItem.price.mul(item.quantity));
      }

      await this.finance.recordTransaction(tx, {
        organizationId: user.organizationId,
        legalEntityId: order.legalEntityId,
        type: 'SHIPMENT_DEBT',
        amount: shipmentValue,
        relatedResource: 'Shipment',
        relatedResourceId: created.id,
        createdByUserId: user.id,
      });

      await withinTransaction?.(tx, created.id);

      const recalculated = await this.recalculateOrderStatus(tx, orderId);
      await tx.order.update({ where: { id: orderId }, data: { status: recalculated } });

      return { shipment: created, newStatus: recalculated };
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'CREATE',
      resource: 'Shipment',
      resourceId: shipment.id,
      after: shipment,
    });

    if (newStatus !== order.status) {
      await this.orders.notifyOrderStatusChanged({ ...order, status: newStatus }, user.id);
    }

    return shipment;
  }

  private async getShippedQuantities(orderId: string): Promise<Map<string, Prisma.Decimal>> {
    const items = await this.prisma.shipmentItem.findMany({ where: { shipment: { orderId } } });
    const totals = new Map<string, Prisma.Decimal>();
    for (const item of items) {
      totals.set(item.orderItemId, (totals.get(item.orderItemId) ?? new Prisma.Decimal(0)).add(item.quantity));
    }
    return totals;
  }

  private async recalculateOrderStatus(tx: Prisma.TransactionClient, orderId: string): Promise<'PARTIALLY_SHIPPED' | 'CLOSED'> {
    const orderItems = await tx.orderItem.findMany({ where: { orderId } });
    const shippedItems = await tx.shipmentItem.findMany({ where: { shipment: { orderId } } });

    const shippedByItem = new Map<string, Prisma.Decimal>();
    for (const item of shippedItems) {
      shippedByItem.set(item.orderItemId, (shippedByItem.get(item.orderItemId) ?? new Prisma.Decimal(0)).add(item.quantity));
    }

    const fullyShipped = orderItems.every((item) => (shippedByItem.get(item.id) ?? new Prisma.Decimal(0)).greaterThanOrEqualTo(item.quantity));
    return fullyShipped ? 'CLOSED' : 'PARTIALLY_SHIPPED';
  }
}
