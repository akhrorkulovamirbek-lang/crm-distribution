import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { FinanceService } from '../finance/finance.service.js';
import { CREDIT_LIMIT_WARNING_RATIO, OrdersService } from '../orders/orders.service.js';
import { SalesStatsService, type SalesGroup } from '../reports/sales-stats.service.js';
import { buildScopeWhere } from '../permissions/permission-scope.helper.js';
import { Prisma } from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { addDays, dayKey, daysOf, firstDayOfMonth, parsePeriod } from '../common/period.js';
import { isCashMethod, tonnesOf } from '../common/units.js';

const SCOPE_FIELDS = { ownerField: 'assignedManagerId', regionField: 'regionId' } as const;

/** How many rows each "top" chart and each "Требуют внимания" list shows. */
const TOP = 5;
const CHART_DAYS = 30;

/** §49 "низкие остатки": a position is low when less is available than the product's own
 * "минимальный остаток" (Product.minStock, set on the product card). For products where nobody
 * has set one yet, this many units — a blunt stand-in, since 10 tonnes and 10 bags are not the
 * same thing. */
const LOW_STOCK_FALLBACK_THRESHOLD = 10;

/** How many products the "Остатки на складах" block lists; the rest are one click away. */
const STOCK_ROWS = 8;
const STOCK_STATE_ORDER = { OUT: 0, LOW: 1, OK: 2 } as const;

export interface ChartPoint {
  label: string;
  value: number;
}

const topByOrdered = (groups: SalesGroup[]): ChartPoint[] =>
  groups
    .filter((g) => g.ordered.greaterThan(0))
    .sort((a, b) => b.ordered.comparedTo(a.ordered))
    .slice(0, TOP)
    .map((g) => ({ label: g.label, value: g.ordered.toNumber() }));

/** §49/§50. One endpoint serves both dashboards: every block is computed inside the §10 scope
 * of the permission that guards the matching screen, and a block the user has no permission for
 * comes back as null. So a director sees company-wide figures and a manager with OWN scopes sees
 * "мои продажи, мои клиенты, моя просрочка" — from the same code, with no role checks.
 *
 * Blocks are awaited one after another on purpose: the local `prisma dev` database misbehaves
 * under several simultaneous queries (see README), and a dashboard is not worth that risk. */
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sales: SalesStatsService,
    private readonly finance: FinanceService,
    private readonly orders: OrdersService,
  ) {}

  async get(user: AuthenticatedUser) {
    const can = (code: string) => code in user.permissionScopes;
    const now = new Date();

    const debts = can('finance.debt.view') ? await this.finance.listDebts(user, {}) : null;

    return {
      today: dayKey(now),
      sales: can('orders.view') ? await this.salesBlock(user, now) : null,
      charts: can('orders.view') ? await this.chartsBlock(user, now) : null,
      finance: debts
        ? {
            totalDebt: debts.reduce((sum, d) => sum.add(d.totalDebt), new Prisma.Decimal(0)).toNumber(),
            overdueDebt: debts.reduce((sum, d) => sum.add(d.overdueDebt), new Prisma.Decimal(0)).toNumber(),
            overdueLegalEntities: debts.filter((d) => d.overdueDebt.greaterThan(0)).length,
          }
        : null,
      clients: can('clients.view')
        ? {
            active: await this.prisma.client.count({
              where: {
                organizationId: user.organizationId,
                status: 'ACTIVE',
                ...buildScopeWhere(user, 'clients.view', SCOPE_FIELDS),
              },
            }),
          }
        : null,
      stock: can('warehouse.view') ? await this.stockBlock(user) : null,
      approvals: {
        // Decisions waiting for anyone who may approve — only meaningful to those who can see them.
        pending: can('approvals.view')
          ? await this.prisma.approval.count({ where: { organizationId: user.organizationId, status: 'PENDING' } })
          : null,
        // §50 "мои согласования": the user's own requests still undecided.
        myPendingRequests: await this.prisma.approval.count({
          where: { organizationId: user.organizationId, status: 'PENDING', requestedById: user.id },
        }),
      },
      attention: {
        overdue: debts
          ? debts
              .filter((d) => d.overdueDebt.greaterThan(0))
              .sort((a, b) => b.overdueDebt.comparedTo(a.overdueDebt))
              .slice(0, TOP)
              .map((d) => ({
                legalEntityId: d.legalEntityId,
                clientId: d.legalEntity.client.id,
                clientName: d.legalEntity.client.name,
                legalEntityName: d.legalEntity.name,
                overdueDebt: d.overdueDebt.toNumber(),
                daysOverdue: d.daysOverdue,
              }))
          : null,
        creditLimits: can('finance.debt.view') ? await this.creditLimitsNearingBlock(user, now) : null,
        approvals: can('approvals.view') ? await this.pendingApprovalsBlock(user) : null,
        lowStocks: can('warehouse.view') ? await this.lowStocksBlock(user) : null,
      },
    };
  }

  /** The Обзор's money-and-tonnes picture for a period (default: this month):
   * - sales: dynamics, turnover, tonnes, top clients, top grades — by shipment (what left the
   *   plant), within the user's orders.view scope;
   * - profit: shipped value minus себестоимость (Product.costPrice) of what was shipped;
   * - cash: money in (client payments) and out (supplier payments + expenses), cash vs transfer;
   * - settlements: what clients owe / prepaid, what we owe suppliers / where we overpaid.
   * Each block is null without its permission. */
  async overview(user: AuthenticatedUser, from?: string, to?: string) {
    const can = (code: string) => code in user.permissionScopes;
    const period = parsePeriod(from, to);
    const zero = () => new Prisma.Decimal(0);

    let sales = null;
    let profit = null;
    if (can('orders.view')) {
      const shipments = await this.prisma.shipment.findMany({
        where: {
          shippedAt: { gte: period.from, lte: period.to },
          order: { organizationId: user.organizationId, ...buildScopeWhere(user, 'orders.view', SCOPE_FIELDS) },
        },
        select: {
          shippedAt: true,
          order: { select: { packaging: true, client: { select: { id: true, name: true } } } },
          items: {
            select: {
              quantity: true,
              orderItem: { select: { unit: true, price: true, product: { select: { id: true, name: true, costPrice: true } } } },
            },
          },
        },
      });

      const days = daysOf(period);
      const byMonth = days.length > 62; // a year reads better by month
      const bucket = (at: Date) => (byMonth ? dayKey(at).slice(0, 7) : dayKey(at));
      const buckets = new Map<string, { tonnes: number; amount: number }>();
      for (const d of days) buckets.set(byMonth ? d.slice(0, 7) : d, { tonnes: 0, amount: 0 });

      const clients = new Map<string, { name: string; tonnes: number; amount: number }>();
      const grades = new Map<string, { name: string; tonnes: number; amount: number }>();
      let tonnes = 0;
      let amount = zero();
      let cost = zero();
      let costedAmount = zero();
      const withoutCost = new Set<string>();

      for (const s of shipments) {
        const b = buckets.get(bucket(s.shippedAt)) ?? { tonnes: 0, amount: 0 };
        for (const item of s.items) {
          const value = item.quantity.mul(item.orderItem.price);
          const t = tonnesOf(item.quantity, item.orderItem.unit, item.orderItem.product.name);
          tonnes += t;
          amount = amount.add(value);
          b.tonnes += t;
          b.amount += value.toNumber();

          const c = clients.get(s.order.client.id) ?? { name: s.order.client.name, tonnes: 0, amount: 0 };
          c.tonnes += t;
          c.amount += value.toNumber();
          clients.set(s.order.client.id, c);

          const product = item.orderItem.product;
          // «М400 в мешках 50 кг» already says how it is packed
          const named = /мешк|навал/i.test(product.name);
          const packaging = named ? '' : s.order.packaging === 'BULK' ? ' навал' : s.order.packaging === 'BAG' ? ' мешок' : '';
          const gKey = `${product.id}|${s.order.packaging ?? ''}`;
          const g = grades.get(gKey) ?? { name: `${product.name}${packaging}`, tonnes: 0, amount: 0 };
          g.tonnes += t;
          g.amount += value.toNumber();
          grades.set(gKey, g);

          if (product.costPrice === null) {
            withoutCost.add(product.name);
          } else {
            cost = cost.add(item.quantity.mul(product.costPrice));
            costedAmount = costedAmount.add(value);
          }
        }
        buckets.set(bucket(s.shippedAt), b);
      }

      const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;
      const top = (m: Map<string, { name: string; tonnes: number; amount: number }>) =>
        [...m.values()]
          .sort((a, b) => b.tonnes - a.tonnes || b.amount - a.amount)
          .slice(0, TOP)
          .map((x) => ({ name: x.name, tonnes: round(x.tonnes), amount: round(x.amount, 2) }));

      sales = {
        groupedBy: byMonth ? ('month' as const) : ('day' as const),
        dynamics: [...buckets.entries()].map(([label, v]) => ({ label, tonnes: round(v.tonnes), amount: round(v.amount, 2) })),
        turnover: amount.toNumber(),
        tonnes: round(tonnes),
        shipments: shipments.length,
        topClients: top(clients),
        topGrades: top(grades),
      };

      if (can('suppliers.view')) {
        const gross = costedAmount.sub(cost);
        profit = {
          revenue: costedAmount.toNumber(),
          cost: cost.toNumber(),
          profit: gross.toNumber(),
          margin: costedAmount.greaterThan(0) ? Math.round(gross.div(costedAmount).toNumber() * 1000) / 10 : null,
          // shipped products with no себестоимость are left out of the profit — and named
          productsWithoutCost: [...withoutCost],
        };
      }
    }

    let cashIn = null;
    if (can('finance.debt.view')) {
      const payments = await this.prisma.payment.findMany({
        where: {
          paymentDate: { gte: period.from, lte: period.to },
          legalEntity: { client: { organizationId: user.organizationId, ...buildScopeWhere(user, 'finance.debt.view', SCOPE_FIELDS) } },
        },
        select: { amount: true, method: true },
      });
      let cash = zero();
      let transfer = zero();
      for (const p of payments) {
        if (isCashMethod(p.method)) cash = cash.add(p.amount);
        else transfer = transfer.add(p.amount);
      }
      cashIn = { cash: cash.toNumber(), transfer: transfer.toNumber(), total: cash.add(transfer).toNumber() };
    }

    let cashOut = null;
    let suppliers = null;
    if (can('suppliers.view')) {
      const supplierPayments = await this.prisma.supplierTransaction.findMany({
        // paid with our cement (GOODS) is not money going out
        where: { organizationId: user.organizationId, type: 'PAYMENT', method: { not: 'GOODS' }, date: { gte: period.from, lte: period.to } },
        select: { amount: true, method: true },
      });
      const expenses = await this.prisma.expense.findMany({
        where: { organizationId: user.organizationId, date: { gte: period.from, lte: period.to } },
        select: { amount: true, method: true },
      });
      let cash = zero();
      let transfer = zero();
      let toSuppliers = zero();
      let otherExpenses = zero();
      for (const p of supplierPayments) {
        const value = p.amount.abs();
        toSuppliers = toSuppliers.add(value);
        if (p.method === 'CASH') cash = cash.add(value);
        else transfer = transfer.add(value);
      }
      for (const e of expenses) {
        otherExpenses = otherExpenses.add(e.amount);
        if (e.method === 'CASH') cash = cash.add(e.amount);
        else transfer = transfer.add(e.amount);
      }
      cashOut = {
        cash: cash.toNumber(),
        transfer: transfer.toNumber(),
        total: cash.add(transfer).toNumber(),
        toSuppliers: toSuppliers.toNumber(),
        otherExpenses: otherExpenses.toNumber(),
      };

      const balances = await this.prisma.supplierTransaction.groupBy({
        by: ['supplierId'],
        where: { organizationId: user.organizationId },
        _sum: { amount: true },
      });
      const names = new Map(
        (await this.prisma.supplier.findMany({ where: { organizationId: user.organizationId }, select: { id: true, name: true } })).map((s) => [s.id, s.name]),
      );
      let weOwe = zero();
      let prepaid = zero();
      const prepaidList: { supplierId: string; name: string; amount: number }[] = [];
      const oweList: { supplierId: string; name: string; amount: number }[] = [];
      for (const b of balances) {
        const value = b._sum.amount ?? zero();
        if (value.greaterThan(0)) {
          weOwe = weOwe.add(value);
          oweList.push({ supplierId: b.supplierId, name: names.get(b.supplierId) ?? '', amount: value.toNumber() });
        } else if (value.lessThan(0)) {
          prepaid = prepaid.add(value.abs());
          prepaidList.push({ supplierId: b.supplierId, name: names.get(b.supplierId) ?? '', amount: value.abs().toNumber() });
        }
      }
      suppliers = {
        weOwe: weOwe.toNumber(),
        prepaid: prepaid.toNumber(),
        owe: oweList.sort((a, b) => b.amount - a.amount).slice(0, TOP),
        prepaidTo: prepaidList.sort((a, b) => b.amount - a.amount),
      };
    }

    let clientsBalance = null;
    if (can('finance.debt.view')) {
      const debts = await this.finance.listDebts(user, {});
      let owe = zero();
      let prepaid = zero();
      for (const d of debts) {
        if (d.totalDebt.greaterThan(0)) owe = owe.add(d.totalDebt);
        else prepaid = prepaid.add(d.totalDebt.abs());
      }
      clientsBalance = {
        owe: owe.toNumber(),
        prepaid: prepaid.toNumber(),
        overdue: debts.reduce((sum, d) => sum.add(d.overdueDebt), zero()).toNumber(),
      };
    }

    return { period: { from: period.fromDay, to: period.toDay }, sales, profit, cashIn, cashOut, clientsBalance, suppliers };
  }

  private async salesBlock(user: AuthenticatedUser, now: Date) {
    const today = dayKey(now);
    const todayTotals = await this.sales.totals(user, parsePeriod(today, today, now));
    const monthTotals = await this.sales.totals(user, parsePeriod(firstDayOfMonth(today), today, now));

    const ordersInProgress = await this.prisma.order.count({
      where: {
        organizationId: user.organizationId,
        ...buildScopeWhere(user, 'orders.view', SCOPE_FIELDS),
        status: { in: ['PENDING_APPROVAL', 'CONFIRMED', 'READY_TO_SHIP', 'PARTIALLY_SHIPPED'] },
      },
    });

    return {
      today: todayTotals.ordered.toNumber(),
      month: monthTotals.ordered.toNumber(),
      ordersToday: todayTotals.orders,
      ordersMonth: monthTotals.orders,
      ordersInProgress,
      shippedToday: todayTotals.shipped.toNumber(),
      shippedMonth: monthTotals.shipped.toNumber(),
    };
  }

  private async chartsBlock(user: AuthenticatedUser, now: Date) {
    const today = dayKey(now);
    const lastDays = parsePeriod(addDays(today, -(CHART_DAYS - 1)), today, now);
    const month = parsePeriod(firstDayOfMonth(today), today, now);

    const byDay = new Map((await this.sales.aggregate(user, lastDays, 'day')).map((g) => [g.key, g.ordered.toNumber()]));

    return {
      // every day of the window, so a day without sales shows as an empty bar rather than a gap
      salesByDay: daysOf(lastDays).map((day) => ({ label: day, value: byDay.get(day) ?? 0 })),
      salesByRegion: topByOrdered(await this.sales.aggregate(user, month, 'region')),
      salesByManager: topByOrdered(await this.sales.aggregate(user, month, 'manager')),
      salesByProduct: topByOrdered(await this.sales.aggregate(user, month, 'product')),
    };
  }

  /** Legal entities at or past CREDIT_LIMIT_WARNING_RATIO of their current limit — the same
   * exposure figure (debt + unshipped confirmed orders) the §35 check and the notification use. */
  private async creditLimitsNearingBlock(user: AuthenticatedUser, now: Date) {
    const limits = await this.prisma.creditLimit.findMany({
      where: {
        status: 'ACTIVE',
        startDate: { lte: now },
        OR: [{ endDate: null }, { endDate: { gte: now } }],
        legalEntity: {
          client: { organizationId: user.organizationId, ...buildScopeWhere(user, 'finance.debt.view', SCOPE_FIELDS) },
        },
      },
      orderBy: { startDate: 'desc' },
      select: {
        legalEntityId: true,
        amount: true,
        legalEntity: { select: { name: true, client: { select: { id: true, name: true } } } },
      },
    });

    const nearing = [];
    const seen = new Set<string>();
    for (const limit of limits) {
      if (seen.has(limit.legalEntityId)) continue; // an older limit, superseded by the first one seen
      seen.add(limit.legalEntityId);
      if (limit.amount.lessThanOrEqualTo(0)) continue;

      const exposure = await this.orders.committedExposure(limit.legalEntityId);
      const ratio = exposure.div(limit.amount).toNumber();
      if (ratio < CREDIT_LIMIT_WARNING_RATIO) continue;

      nearing.push({
        legalEntityId: limit.legalEntityId,
        clientId: limit.legalEntity.client.id,
        clientName: limit.legalEntity.client.name,
        legalEntityName: limit.legalEntity.name,
        limit: limit.amount.toNumber(),
        used: exposure.toNumber(),
        percent: Math.round(ratio * 100),
      });
    }
    return nearing.sort((a, b) => b.percent - a.percent).slice(0, TOP);
  }

  private pendingApprovalsBlock(user: AuthenticatedUser) {
    return this.prisma.approval.findMany({
      where: { organizationId: user.organizationId, status: 'PENDING' },
      select: {
        id: true,
        type: true,
        reason: true,
        createdAt: true,
        requestedBy: { select: { fullName: true } },
      },
      orderBy: { createdAt: 'asc' }, // the longest-waiting first
      take: TOP,
    });
  }

  /** Stock per product, summed over all active warehouses — the "сколько у нас есть" glance.
   * Products that are out or running low come first, so the short list never hides a problem. */
  private async stockBlock(user: AuthenticatedUser) {
    const stocks = await this.prisma.stock.findMany({
      // what can be sold; сырьё has its own tab on Склад
      where: { warehouse: { organizationId: user.organizationId, status: 'ACTIVE' }, product: { status: 'ACTIVE', kind: 'FINISHED' } },
      select: {
        quantityOnHand: true,
        quantityReserved: true,
        warehouseId: true,
        product: { select: { id: true, sku: true, name: true, unit: true, minStock: true } },
      },
    });

    const zero = new Prisma.Decimal(0);
    const byProduct = new Map<
      string,
      { product: (typeof stocks)[number]['product']; onHand: Prisma.Decimal; reserved: Prisma.Decimal; warehouses: Set<string> }
    >();
    for (const s of stocks) {
      const entry = byProduct.get(s.product.id) ?? { product: s.product, onHand: zero, reserved: zero, warehouses: new Set<string>() };
      entry.onHand = entry.onHand.add(s.quantityOnHand);
      entry.reserved = entry.reserved.add(s.quantityReserved);
      entry.warehouses.add(s.warehouseId);
      byProduct.set(s.product.id, entry);
    }

    const rows = [...byProduct.values()]
      .map(({ product, onHand, reserved, warehouses }) => {
        const available = onHand.sub(reserved);
        const threshold = product.minStock ?? new Prisma.Decimal(LOW_STOCK_FALLBACK_THRESHOLD);
        const state: keyof typeof STOCK_STATE_ORDER = available.lessThanOrEqualTo(0) ? 'OUT' : available.lessThan(threshold) ? 'LOW' : 'OK';
        return {
          productId: product.id,
          sku: product.sku,
          productName: product.name,
          unit: product.unit,
          onHand: onHand.toNumber(),
          reserved: reserved.toNumber(),
          available: available.toNumber(),
          warehouses: warehouses.size,
          state,
        };
      })
      .sort((a, b) => STOCK_STATE_ORDER[a.state] - STOCK_STATE_ORDER[b.state] || a.productName.localeCompare(b.productName, 'ru'));

    return {
      products: rows.length,
      running: rows.filter((r) => r.state !== 'OK').length,
      rows: rows.slice(0, STOCK_ROWS),
    };
  }

  private async lowStocksBlock(user: AuthenticatedUser) {
    const stocks = await this.prisma.stock.findMany({
      where: { warehouse: { organizationId: user.organizationId, status: 'ACTIVE' }, product: { status: 'ACTIVE' } },
      select: {
        quantityOnHand: true,
        quantityReserved: true,
        warehouse: { select: { id: true, name: true } },
        product: { select: { id: true, sku: true, name: true, unit: true, minStock: true } },
      },
    });

    return stocks
      .map((s) => ({
        stock: s,
        available: s.quantityOnHand.sub(s.quantityReserved),
        threshold: s.product.minStock ?? new Prisma.Decimal(LOW_STOCK_FALLBACK_THRESHOLD),
      }))
      .filter(({ available, threshold }) => available.lessThan(threshold))
      // the further below its own minimum, the higher in the list
      .sort((a, b) => a.available.div(a.threshold).comparedTo(b.available.div(b.threshold)))
      .slice(0, TOP)
      .map(({ stock, available, threshold }) => ({
        productId: stock.product.id,
        minStock: threshold.toNumber(),
        warehouseId: stock.warehouse.id,
        warehouseName: stock.warehouse.name,
        sku: stock.product.sku,
        productName: stock.product.name,
        unit: stock.product.unit,
        available: available.toNumber(),
      }));
  }
}
