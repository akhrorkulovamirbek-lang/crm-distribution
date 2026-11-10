import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { ShipmentsService } from '../shipments/shipments.service.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { Prisma } from '../generated/prisma/client.js';
import { FinanceService } from '../finance/finance.service.js';
import { CreditLimitsService } from '../credit-limits/credit-limits.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ArriveDto, CancelWeighingDto, CompleteWeighingDto, ReleaseWeighingDto, TareDto } from './dto/weighing.dto.js';

const WITH_RELATIONS = {
  order: {
    select: {
      id: true,
      orderNumber: true,
      status: true,
      packaging: true,
      client: { select: { id: true, name: true } },
      legalEntity: { select: { id: true, name: true } },
      warehouse: { select: { id: true, name: true } },
    },
  },
  orderItem: { select: { id: true, quantity: true, unit: true, product: { select: { id: true, sku: true, name: true } } } },
} as const;

/** Orders a truck can still be loaded for. */
const SHIPPABLE = ['CONFIRMED', 'PARTIALLY_SHIPPED'] as const;

/** The scale weighs tonnes; an order line counts in its product's unit. How many of that unit
 * one tonne is — or null for a product that is not sold by weight (bags, pieces), which cannot
 * go through the weighbridge at all. */
function unitsPerTonne(unit: string): number | null {
  const u = unit.trim().toLowerCase();
  if (u === 'т' || u === 'тн' || u.startsWith('тонн')) return 1;
  if (u === 'кг' || u.startsWith('килограмм')) return 1000;
  return null;
}

const clean = (value?: string) => value?.trim() || null;

/** A truck still on the plant's territory: on the parking lot or under loading. */
const ON_SITE = ['QUEUED', 'LOADING'] as const;

@Injectable()
export class WeighingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly orders: OrdersService,
    private readonly shipments: ShipmentsService,
    private readonly finance: FinanceService,
    private readonly creditLimits: CreditLimitsService,
    private readonly notifications: NotificationsService,
  ) {}

  /** May this client's truck go onto the scale? The client must not owe more than they are
   * allowed to:
   * - no credit limit: no debt at all;
   * - a credit limit: debt plus everything ordered and not yet shipped (the same exposure the
   *   order's confirmation was checked against, §35) must fit inside it.
   * Management can let a blocked truck through anyway (`release`). */
  async paymentCheck(legalEntityId: string) {
    const debt = await this.finance.getLegalEntityDebt(this.prisma, legalEntityId);
    const limit = (await this.creditLimits.getCurrentAmount(legalEntityId))?.amount ?? null;
    if (limit === null) {
      return { blocked: debt.greaterThan(0) ? ('DEBT' as const) : null, debt: debt.toNumber(), limit: null, exposure: null };
    }
    const exposure = await this.orders.committedExposure(legalEntityId);
    return {
      blocked: exposure.greaterThan(limit) ? ('LIMIT' as const) : null,
      debt: debt.toNumber(),
      limit: limit.toNumber(),
      exposure: exposure.toNumber(),
    };
  }

  /** Trucks on site (queue + loading) plus everything that left in the last 24 hours. Trucks on
   * site carry the client's payment check — what decides whether the truck may go onto the scale. */
  async list(user: AuthenticatedUser) {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const weighings = await this.prisma.weighing.findMany({
      where: {
        organizationId: user.organizationId,
        OR: [{ status: { in: [...ON_SITE] } }, { arrivedAt: { gte: since } }],
      },
      include: WITH_RELATIONS,
      orderBy: { arrivedAt: 'asc' }, // the queue's order: first come, first weighed
    });

    const checks = new Map<string, Awaited<ReturnType<WeighingsService['paymentCheck']>>>();
    for (const w of weighings) {
      if (!(ON_SITE as readonly string[]).includes(w.status) || checks.has(w.order.legalEntity.id)) continue;
      checks.set(w.order.legalEntity.id, await this.paymentCheck(w.order.legalEntity.id));
    }
    return weighings.map((w) => ({ ...w, payment: checks.get(w.order.legalEntity.id) ?? null }));
  }

  /** What the operator picks from when a truck arrives: every order line of the organization
   * that still has something to ship and is sold by weight. No prices — the weighbridge has no
   * business with them. `inLoading` is what trucks under loading right now are expected to take. */
  async openOrderLines(user: AuthenticatedUser) {
    const orders = await this.prisma.order.findMany({
      where: { organizationId: user.organizationId, status: { in: [...SHIPPABLE] } },
      select: {
        id: true,
        orderNumber: true,
        vehicleNumber: true,
        packaging: true,
        client: { select: { name: true } },
        legalEntity: { select: { name: true } },
        warehouse: { select: { name: true } },
        items: {
          select: {
            id: true,
            quantity: true,
            unit: true,
            product: { select: { sku: true, name: true } },
            shipmentItems: { select: { quantity: true } },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    const lines = [];
    for (const order of orders) {
      for (const item of order.items) {
        const perTonne = unitsPerTonne(item.unit);
        if (perTonne === null) continue;
        const shipped = item.shipmentItems.reduce((sum, s) => sum.add(s.quantity), new Prisma.Decimal(0));
        const remaining = item.quantity.sub(shipped);
        if (remaining.lessThanOrEqualTo(0)) continue;
        lines.push({
          orderItemId: item.id,
          orderId: order.id,
          orderNumber: order.orderNumber,
          vehicleNumber: order.vehicleNumber,
          packaging: order.packaging,
          clientName: order.client.name,
          legalEntityName: order.legalEntity.name,
          warehouseName: order.warehouse.name,
          productName: item.product.name,
          sku: item.product.sku,
          unit: item.unit,
          ordered: item.quantity.toNumber(),
          remaining: remaining.toNumber(),
          remainingTonnes: remaining.div(perTonne).toNumber(),
        });
      }
    }
    return lines;
  }

  /** The guard saw the truck arrive: it stands on the parking lot, waiting its turn. Nothing is
   * weighed yet. If the client may not load right now, management hears about it at once — they
   * are the ones who can either chase the payment or let the truck through. */
  async arrive(user: AuthenticatedUser, dto: ArriveDto) {
    const item = await this.prisma.orderItem.findFirst({
      where: { id: dto.orderItemId, order: { organizationId: user.organizationId } },
      select: { id: true, unit: true, orderId: true, order: { select: { status: true, orderNumber: true, vehicleNumber: true } } },
    });
    if (!item) throw new NotFoundException('Позиция заказа не найдена');
    if (!SHIPPABLE.includes(item.order.status as (typeof SHIPPABLE)[number])) {
      throw new ConflictException(`Заказ ${item.order.orderNumber} сейчас нельзя отгружать`);
    }
    if (unitsPerTonne(item.unit) === null) {
      throw new BadRequestException(`Товар считается в «${item.unit}», а не по весу — через весовую он не отгружается`);
    }

    // The truck is named in the order by whoever took it; the operator types one only if not.
    const vehicleNumber = clean(dto.vehicleNumber) ?? item.order.vehicleNumber;
    if (!vehicleNumber) throw new BadRequestException(`В заказе ${item.order.orderNumber} не указана машина — впишите её номер`);
    const busy = await this.prisma.weighing.findFirst({
      where: { organizationId: user.organizationId, status: { in: [...ON_SITE] }, vehicleNumber: { equals: vehicleNumber, mode: 'insensitive' } },
      select: { status: true },
    });
    if (busy) {
      throw new ConflictException(`Машина ${vehicleNumber} уже ${busy.status === 'QUEUED' ? 'стоит в очереди' : 'на погрузке'}`);
    }

    const weighing = await this.prisma.weighing.create({
      data: {
        organizationId: user.organizationId,
        orderId: item.orderId,
        orderItemId: item.id,
        vehicleNumber,
        comment: clean(dto.comment),
        createdByUserId: user.id,
      },
      include: WITH_RELATIONS,
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'CREATE',
      resource: 'Weighing',
      resourceId: weighing.id,
      after: weighing,
    });

    const check = await this.paymentCheck(weighing.order.legalEntity.id);
    if (check.blocked) {
      const why = check.blocked === 'DEBT' ? `долг ${check.debt}` : `превышен кредитный лимит ${check.limit} (с заказами ${check.exposure})`;
      await this.notifications.notifyUsersWithPermission(
        user.organizationId,
        'weighing.release',
        {
          type: 'weighing.blocked',
          title: 'Машина ждёт на парковке',
          message: `Машина ${weighing.vehicleNumber} клиента «${weighing.order.client.name}» (${weighing.order.orderNumber}) не может заехать на весы: ${why}.`,
          resource: 'Weighing',
          resourceId: weighing.id,
        },
        user.id,
      );
    }
    return weighing;
  }

  /** First weighing, when the truck's turn comes. The client must owe nothing: a truck whose
   * client has a debt goes back to the parking lot until the money reaches the plant's account
   * (the payment is recorded in Оплаты, and the very next try succeeds). */
  async tare(user: AuthenticatedUser, id: string, dto: TareDto) {
    const weighing = await this.findOnSite(user, id, 'QUEUED');
    if (!weighing.releasedAt) {
      const check = await this.paymentCheck(weighing.order.legalEntity.id);
      if (check.blocked === 'DEBT') {
        throw new ConflictException(`У клиента «${weighing.order.client.name}» долг ${check.debt} — машина ждёт, пока клиент не оплатит или руководство не разрешит`);
      }
      if (check.blocked === 'LIMIT') {
        throw new ConflictException(
          `У клиента «${weighing.order.client.name}» превышен кредитный лимит ${check.limit} (долг с заказами ${check.exposure}) — машина ждёт оплату или разрешение руководства`,
        );
      }
    }

    const updated = await this.prisma.weighing.updateMany({
      where: { id, status: 'QUEUED' },
      data: { status: 'LOADING', tareWeight: dto.tareWeight, tareAt: new Date() },
    });
    if (updated.count !== 1) throw new ConflictException('Эту машину уже взвесили');

    const after = await this.prisma.weighing.findUniqueOrThrow({ where: { id }, include: WITH_RELATIONS });
    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'UPDATE',
      resource: 'Weighing',
      resourceId: id,
      before: weighing,
      after,
    });
    return after;
  }

  /** Second weighing: the loaded truck. Нетто = брутто − тара becomes a shipment of that order
   * line — stock drops, the client's debt grows, the order moves on (ShipmentsService). */
  async complete(user: AuthenticatedUser, id: string, dto: CompleteWeighingDto) {
    const weighing = await this.findOnSite(user, id, 'LOADING');
    const tareWeight = weighing.tareWeight!; // LOADING always has one
    const gross = new Prisma.Decimal(dto.grossWeight);
    const net = gross.sub(tareWeight);
    if (net.lessThanOrEqualTo(0)) {
      throw new BadRequestException(
        `Вес гружёной машины (${gross.toString()} т) должен быть больше веса пустой (${tareWeight.toString()} т)`,
      );
    }

    const perTonne = unitsPerTonne(weighing.orderItem.unit) ?? 1;
    const quantity = net.mul(perTonne);
    const order = await this.orders.findOneUnscoped(user.organizationId, weighing.orderId);

    const shipment = await this.shipments.createForOrder(
      user,
      order,
      {
        items: [{ orderItemId: weighing.orderItemId, quantity: quantity.toNumber() }],
        vehicleNumber: weighing.vehicleNumber,
        driverName: weighing.driverName ?? undefined,
        driverPhone: weighing.driverPhone ?? undefined,
        comment: weighing.comment ?? undefined,
      },
      async (tx, shipmentId) => {
        // Guarded on LOADING: two clicks on "Отгрузить" must not ship the truck twice.
        const updated = await tx.weighing.updateMany({
          where: { id, status: 'LOADING' },
          data: {
            status: 'COMPLETED',
            grossWeight: gross,
            netWeight: net,
            grossAt: new Date(),
            shipmentId,
            completedByUserId: user.id,
          },
        });
        if (updated.count !== 1) throw new ConflictException('Это взвешивание уже завершено');
      },
    );

    const after = await this.prisma.weighing.findUniqueOrThrow({ where: { id }, include: WITH_RELATIONS });
    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'UPDATE',
      resource: 'Weighing',
      resourceId: id,
      before: weighing,
      after: { ...after, shipmentId: shipment.id },
    });
    return after;
  }

  /** Management lets a blocked truck onto the scale. Recorded with who and why. */
  async release(user: AuthenticatedUser, id: string, dto: ReleaseWeighingDto) {
    const weighing = await this.findOnSite(user, id, 'QUEUED');
    if (weighing.releasedAt) return weighing;
    const after = await this.prisma.weighing.update({
      where: { id },
      data: { releasedByUserId: user.id, releasedAt: new Date(), releaseComment: clean(dto.comment) },
      include: WITH_RELATIONS,
    });
    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'UPDATE',
      resource: 'Weighing',
      resourceId: id,
      before: { releasedAt: null },
      after: { releasedAt: after.releasedAt, releaseComment: after.releaseComment },
    });
    return after;
  }

  /** The truck left without being loaded (or the wrong order was picked). Only while it is still
   * on site — a completed one is a shipment, and a shipment is a recorded fact. */
  async cancel(user: AuthenticatedUser, id: string, dto: CancelWeighingDto) {
    const weighing = await this.findOnSite(user, id);
    const after = await this.prisma.weighing.update({
      where: { id },
      data: { status: 'CANCELLED', cancelReason: dto.reason.trim(), completedByUserId: user.id },
      include: WITH_RELATIONS,
    });
    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'UPDATE',
      resource: 'Weighing',
      resourceId: id,
      before: weighing,
      after,
    });
    return after;
  }

  /** A truck still on site; `status` narrows it to the queue or to loading. */
  private async findOnSite(user: AuthenticatedUser, id: string, status?: (typeof ON_SITE)[number]) {
    const weighing = await this.prisma.weighing.findFirst({
      where: { id, organizationId: user.organizationId },
      include: WITH_RELATIONS,
    });
    if (!weighing) throw new NotFoundException('Машина не найдена');
    if (!(ON_SITE as readonly string[]).includes(weighing.status)) throw new ConflictException('Эта машина уже уехала');
    if (status === 'QUEUED' && weighing.status !== 'QUEUED') throw new ConflictException('Эту машину уже взвесили');
    if (status === 'LOADING' && weighing.status !== 'LOADING') throw new ConflictException('Сначала взвесьте пустую машину');
    return weighing;
  }
}
