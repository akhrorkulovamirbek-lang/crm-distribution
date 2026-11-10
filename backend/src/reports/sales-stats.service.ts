import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { buildScopeWhere } from '../permissions/permission-scope.helper.js';
import { Prisma } from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { dayKey, type Period } from '../common/period.js';

const ORDER_SCOPE_FIELDS = { ownerField: 'assignedManagerId', regionField: 'regionId' } as const;

/** What counts as a sale: an order from the moment it is confirmed. Drafts and orders still
 * waiting for approval are not sales yet; cancelled and rejected ones never were. The spec lists
 * "продажи" and "отгружено" as separate figures (§49) without defining either — this is the
 * reading used everywhere: продажи = confirmed orders by order date, отгружено = shipments by
 * shipment date. */
export const SALES_STATUSES = ['CONFIRMED', 'READY_TO_SHIP', 'PARTIALLY_SHIPPED', 'CLOSED'] as const;

export const SALES_GROUPINGS = ['day', 'client', 'manager', 'region', 'product'] as const;
export type SalesGroupBy = (typeof SALES_GROUPINGS)[number];

export interface SalesGroup {
  key: string;
  label: string;
  /** Orders in the group (for `product`: orders containing the product). */
  orders: number;
  ordered: Prisma.Decimal;
  shipped: Prisma.Decimal;
  /** Only filled when grouping by product — quantities of different products don't add up. */
  orderedQuantity: Prisma.Decimal;
  shippedQuantity: Prisma.Decimal;
  unit: string | null;
}

export interface ManagerDay {
  day: string;
  managerId: string;
  managerName: string;
  orders: number;
  ordered: Prisma.Decimal;
  shipped: Prisma.Decimal;
  /** Weight-based products only (sold by the tonne or kilogram), in tonnes. */
  orderedTonnes: Prisma.Decimal;
  shippedTonnes: Prisma.Decimal;
}

/** Quantity in `unit` → tonnes; zero for products not sold by weight (bags, pieces). */
function toTonnes(quantity: Prisma.Decimal, unit: string): Prisma.Decimal {
  const u = unit.trim().toLowerCase();
  if (u === 'т' || u === 'тн' || u.startsWith('тонн')) return quantity;
  if (u === 'кг' || u.startsWith('килограмм')) return quantity.div(1000);
  return new Prisma.Decimal(0);
}

const NAMED = { select: { id: true, name: true } } as const;
const MANAGER = { select: { id: true, fullName: true } } as const;
const PRODUCT = { select: { id: true, sku: true, name: true } } as const;

/** One implementation of "sales by X" for both Отчёты (§62) and the Dashboard (§49), so the
 * two can never disagree. Aggregates in memory — fine at MVP volumes; a GROUP BY in SQL is the
 * optimisation §86 has in mind for later. */
@Injectable()
export class SalesStatsService {
  constructor(private readonly prisma: PrismaService) {}

  async aggregate(user: AuthenticatedUser, period: Period, groupBy: SalesGroupBy): Promise<SalesGroup[]> {
    // §10: the same scope the Заказы screen applies.
    const orderWhere = {
      organizationId: user.organizationId,
      ...buildScopeWhere(user, 'orders.view', ORDER_SCOPE_FIELDS),
    };

    const [orders, shipments] = await Promise.all([
      this.prisma.order.findMany({
        where: { ...orderWhere, status: { in: [...SALES_STATUSES] }, createdAt: { gte: period.from, lte: period.to } },
        select: {
          id: true,
          createdAt: true,
          client: NAMED,
          region: NAMED,
          assignedManager: MANAGER,
          items: { select: { amount: true, quantity: true, unit: true, product: PRODUCT } },
        },
      }),
      this.prisma.shipment.findMany({
        where: { order: orderWhere, shippedAt: { gte: period.from, lte: period.to } },
        select: {
          shippedAt: true,
          order: { select: { client: NAMED, region: NAMED, assignedManager: MANAGER } },
          items: { select: { quantity: true, orderItem: { select: { price: true, unit: true, product: PRODUCT } } } },
        },
      }),
    ]);

    const groups = new Map<string, SalesGroup>();
    const group = (key: string, label: string, unit: string | null = null): SalesGroup => {
      let found = groups.get(key);
      if (!found) {
        const zero = new Prisma.Decimal(0);
        found = { key, label, orders: 0, ordered: zero, shipped: zero, orderedQuantity: zero, shippedQuantity: zero, unit };
        groups.set(key, found);
      }
      return found;
    };

    type Party = { client: { id: string; name: string }; region: { id: string; name: string }; assignedManager: { id: string; fullName: string } };
    const partyGroup = (party: Party, at: Date): SalesGroup => {
      switch (groupBy) {
        case 'client':
          return group(party.client.id, party.client.name);
        case 'region':
          return group(party.region.id, party.region.name);
        case 'manager':
          return group(party.assignedManager.id, party.assignedManager.fullName);
        default:
          return group(dayKey(at), dayKey(at));
      }
    };
    const productGroup = (product: { id: string; sku: string; name: string }, unit: string) =>
      group(product.id, `${product.sku} — ${product.name}`, unit);

    for (const order of orders) {
      if (groupBy === 'product') {
        const counted = new Set<string>(); // an order with two lines of one product is still one order
        for (const item of order.items) {
          const target = productGroup(item.product, item.unit);
          if (!counted.has(item.product.id)) {
            counted.add(item.product.id);
            target.orders += 1;
          }
          target.ordered = target.ordered.add(item.amount);
          target.orderedQuantity = target.orderedQuantity.add(item.quantity);
        }
      } else {
        const target = partyGroup(order, order.createdAt);
        target.orders += 1;
        target.ordered = order.items.reduce((sum, item) => sum.add(item.amount), target.ordered);
      }
    }

    for (const shipment of shipments) {
      for (const item of shipment.items) {
        const value = item.orderItem.price.mul(item.quantity);
        const target =
          groupBy === 'product'
            ? productGroup(item.orderItem.product, item.orderItem.unit)
            : partyGroup(shipment.order, shipment.shippedAt);
        target.shipped = target.shipped.add(value);
        target.shippedQuantity = target.shippedQuantity.add(item.quantity);
      }
    }

    return [...groups.values()];
  }

  /** "Кто, когда и сколько продал": one row per manager per day. Same definitions as
   * `aggregate` — продажи by order date, отгружено by shipment date — so a manager's rows add up
   * to their line in the by-manager report. */
  async managerDaily(user: AuthenticatedUser, period: Period): Promise<ManagerDay[]> {
    const orderWhere = {
      organizationId: user.organizationId,
      ...buildScopeWhere(user, 'orders.view', ORDER_SCOPE_FIELDS),
    };
    const orders = await this.prisma.order.findMany({
      where: { ...orderWhere, status: { in: [...SALES_STATUSES] }, createdAt: { gte: period.from, lte: period.to } },
      select: { createdAt: true, assignedManager: MANAGER, items: { select: { amount: true, quantity: true, unit: true } } },
    });
    const shipments = await this.prisma.shipment.findMany({
      where: { order: orderWhere, shippedAt: { gte: period.from, lte: period.to } },
      select: {
        shippedAt: true,
        order: { select: { assignedManager: MANAGER } },
        items: { select: { quantity: true, orderItem: { select: { price: true, unit: true } } } },
      },
    });

    const rows = new Map<string, ManagerDay>();
    const row = (at: Date, manager: { id: string; fullName: string }): ManagerDay => {
      const day = dayKey(at);
      const key = `${day}|${manager.id}`;
      let found = rows.get(key);
      if (!found) {
        const zero = new Prisma.Decimal(0);
        found = { day, managerId: manager.id, managerName: manager.fullName, orders: 0, ordered: zero, shipped: zero, orderedTonnes: zero, shippedTonnes: zero };
        rows.set(key, found);
      }
      return found;
    };

    for (const order of orders) {
      const target = row(order.createdAt, order.assignedManager);
      target.orders += 1;
      for (const item of order.items) {
        target.ordered = target.ordered.add(item.amount);
        target.orderedTonnes = target.orderedTonnes.add(toTonnes(item.quantity, item.unit));
      }
    }
    for (const shipment of shipments) {
      const target = row(shipment.shippedAt, shipment.order.assignedManager);
      for (const item of shipment.items) {
        target.shipped = target.shipped.add(item.orderItem.price.mul(item.quantity));
        target.shippedTonnes = target.shippedTonnes.add(toTonnes(item.quantity, item.orderItem.unit));
      }
    }
    return [...rows.values()];
  }

  /** Whole-period figures (the Dashboard's "продажи сегодня / за месяц", "заказы", "отгружено"). */
  async totals(user: AuthenticatedUser, period: Period) {
    const byDay = await this.aggregate(user, period, 'day');
    return {
      orders: byDay.reduce((sum, g) => sum + g.orders, 0),
      ordered: byDay.reduce((sum, g) => sum.add(g.ordered), new Prisma.Decimal(0)),
      shipped: byDay.reduce((sum, g) => sum.add(g.shipped), new Prisma.Decimal(0)),
    };
  }
}
