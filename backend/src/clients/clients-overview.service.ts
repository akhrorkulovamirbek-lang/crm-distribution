import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { FinanceService } from '../finance/finance.service.js';
import { OWNER_REGION_FIELDS, buildScopeWhere } from '../permissions/permission-scope.helper.js';
import { Prisma } from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { tonnesOf } from '../common/units.js';

export interface ClientOverviewQuery {
  page?: string;
  pageSize?: string;
  regionId?: string;
  assignedManagerId?: string;
  status?: string;
  search?: string;
  hasDebt?: string;
  hasOverdue?: string;
}

/** What the "Состояние" badge of a client row says, worst first. */
export type ClientState = 'limit_exceeded' | 'overdue' | 'idle' | 'ok' | 'inactive';

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
/** A client with no order for this long is shown as "Нет заказов N дней". */
const IDLE_AFTER_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

const positiveInt = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

/** §51 "Экран «Клиенты»": the client list with what a manager wants at a glance — how much the
 * client owes, how much of it is overdue, their bonus, and one word on their state.
 *
 * Debt figures follow `finance.debt.view` and its §10 scope, bonuses follow `bonuses.view`: for a
 * client outside either, that column comes back null (the screen shows a dash) rather than zero.
 *
 * The figures are computed for every matching client before the page is cut, because "есть долг"
 * and "есть просрочка" are filters on computed values. Fine for hundreds of clients; beyond that
 * these belong in a maintained summary table. */
@Injectable()
export class ClientsOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly finance: FinanceService,
  ) {}

  async list(user: AuthenticatedUser, query: ClientOverviewQuery) {
    const organizationId = user.organizationId;
    const search = query.search?.trim();
    const contains = (q: string) => ({ contains: q, mode: 'insensitive' as const });

    const clients = await this.prisma.client.findMany({
      where: {
        organizationId,
        ...buildScopeWhere(user, 'clients.view', OWNER_REGION_FIELDS),
        ...(query.status ? { status: query.status as never } : {}),
        ...(query.regionId ? { regionId: query.regionId } : {}),
        ...(query.assignedManagerId ? { assignedManagerId: query.assignedManagerId } : {}),
        ...(search
          ? { OR: [{ name: contains(search) }, { legalEntities: { some: { OR: [{ name: contains(search) }, { inn: contains(search) }] } } }] }
          : {}),
      },
      select: {
        id: true,
        name: true,
        status: true,
        phone: true,
        clientType: true,
        region: { select: { id: true, name: true } },
        assignedManager: { select: { id: true, fullName: true } },
        legalEntities: { select: { id: true, inn: true } },
        dealer: { select: { id: true, name: true } },
        _count: { select: { outlets: true, dealerClients: true } },
      },
      orderBy: { name: 'asc' },
    });
    const clientIds = clients.map((c) => c.id);

    // --- finance: only for the clients whose debt this user may see
    const financeVisible = new Set(
      'finance.debt.view' in user.permissionScopes
        ? (
            await this.prisma.client.findMany({
              where: { id: { in: clientIds }, ...buildScopeWhere(user, 'finance.debt.view', OWNER_REGION_FIELDS) },
              select: { id: true },
            })
          ).map((c) => c.id)
        : [],
    );
    const financeLegalEntityIds = clients.filter((c) => financeVisible.has(c.id)).flatMap((c) => c.legalEntities.map((le) => le.id));

    const debtByLegalEntity = new Map<string, Prisma.Decimal>();
    const overdueByLegalEntity = new Map<string, Prisma.Decimal>();
    const limitByLegalEntity = new Map<string, Prisma.Decimal>();
    if (financeLegalEntityIds.length > 0) {
      const sums = await this.prisma.financialTransaction.groupBy({
        by: ['legalEntityId'],
        where: { legalEntityId: { in: financeLegalEntityIds } },
        _sum: { amount: true },
      });
      for (const row of sums) debtByLegalEntity.set(row.legalEntityId, row._sum.amount ?? new Prisma.Decimal(0));

      // §30's aging is a walk over the ledger — only worth doing where there is debt at all
      for (const [legalEntityId, debt] of debtByLegalEntity) {
        if (debt.greaterThan(0)) overdueByLegalEntity.set(legalEntityId, (await this.finance.getDebtBreakdown(legalEntityId)).overdueDebt);
      }

      const now = new Date();
      const limits = await this.prisma.creditLimit.findMany({
        where: {
          legalEntityId: { in: financeLegalEntityIds },
          status: 'ACTIVE',
          startDate: { lte: now },
          OR: [{ endDate: null }, { endDate: { gte: now } }],
        },
        orderBy: { startDate: 'desc' },
        select: { legalEntityId: true, amount: true },
      });
      for (const limit of limits) {
        if (!limitByLegalEntity.has(limit.legalEntityId)) limitByLegalEntity.set(limit.legalEntityId, limit.amount); // newest wins
      }
    }

    // --- what each client bought (shipped to them) and paid, all time
    const boughtByClient = new Map<string, { amount: number; tonnes: number }>();
    if ('orders.view' in user.permissionScopes) {
      const shipped = await this.prisma.shipmentItem.findMany({
        where: { shipment: { order: { organizationId, clientId: { in: clientIds }, ...buildScopeWhere(user, 'orders.view', OWNER_REGION_FIELDS) } } },
        select: { quantity: true, orderItem: { select: { price: true, unit: true, product: { select: { name: true } } } }, shipment: { select: { order: { select: { clientId: true } } } } },
      });
      for (const item of shipped) {
        const id = item.shipment.order.clientId;
        const entry = boughtByClient.get(id) ?? { amount: 0, tonnes: 0 };
        entry.amount += item.quantity.mul(item.orderItem.price).toNumber();
        entry.tonnes += tonnesOf(item.quantity, item.orderItem.unit, item.orderItem.product.name);
        boughtByClient.set(id, entry);
      }
    }
    const paidByLegalEntity = new Map<string, number>();
    if (financeLegalEntityIds.length > 0) {
      const paid = await this.prisma.payment.groupBy({
        by: ['legalEntityId'],
        where: { legalEntityId: { in: financeLegalEntityIds } },
        _sum: { amount: true },
      });
      for (const row of paid) paidByLegalEntity.set(row.legalEntityId, (row._sum.amount ?? new Prisma.Decimal(0)).toNumber());
    }

    // --- bonuses
    const bonusesByClient = new Map<string, { unit: string; balance: number }[]>();
    const canSeeBonuses = 'bonuses.view' in user.permissionScopes;
    const bonusVisible = new Set<string>();
    if (canSeeBonuses) {
      const visible = await this.prisma.client.findMany({
        where: { id: { in: clientIds }, ...buildScopeWhere(user, 'bonuses.view', OWNER_REGION_FIELDS) },
        select: { id: true },
      });
      for (const c of visible) bonusVisible.add(c.id);

      const balances = await this.prisma.bonusTransaction.groupBy({
        by: ['clientId', 'unit'],
        where: { clientId: { in: [...bonusVisible] } },
        _sum: { quantity: true },
      });
      for (const row of balances) {
        const balance = row._sum.quantity ?? new Prisma.Decimal(0);
        if (balance.isZero()) continue;
        bonusesByClient.set(row.clientId, [...(bonusesByClient.get(row.clientId) ?? []), { unit: row.unit, balance: balance.toNumber() }]);
      }
    }

    // --- last order
    const lastOrders = await this.prisma.order.groupBy({
      by: ['clientId'],
      where: { organizationId, clientId: { in: clientIds } },
      _max: { createdAt: true },
    });
    const lastOrderAt = new Map(lastOrders.map((row) => [row.clientId, row._max.createdAt]));

    const zero = new Prisma.Decimal(0);
    const rows = clients.map((client) => {
      const seesFinance = financeVisible.has(client.id);
      const legalEntityIds = client.legalEntities.map((le) => le.id);
      const debt = legalEntityIds.reduce((sum, id) => sum.add(debtByLegalEntity.get(id) ?? zero), zero);
      const overdue = legalEntityIds.reduce((sum, id) => sum.add(overdueByLegalEntity.get(id) ?? zero), zero);
      const overLimit = legalEntityIds.some((id) => {
        const limit = limitByLegalEntity.get(id);
        return limit !== undefined && (debtByLegalEntity.get(id) ?? zero).greaterThan(limit);
      });

      const last = lastOrderAt.get(client.id) ?? null;
      const daysSinceLastOrder = last ? Math.floor((Date.now() - last.getTime()) / DAY_MS) : null;

      let state: ClientState = 'ok';
      if (client.status !== 'ACTIVE') state = 'inactive';
      else if (seesFinance && overLimit) state = 'limit_exceeded';
      else if (seesFinance && overdue.greaterThan(0)) state = 'overdue';
      else if (daysSinceLastOrder === null || daysSinceLastOrder >= IDLE_AFTER_DAYS) state = 'idle';

      return {
        id: client.id,
        name: client.name,
        status: client.status,
        phone: client.phone,
        clientType: client.clientType,
        dealer: client.dealer,
        dealerClientCount: client._count.dealerClients,
        inns: client.legalEntities.map((le) => le.inn),
        bought: boughtByClient.get(client.id) ? Math.round(boughtByClient.get(client.id)!.amount * 100) / 100 : 'orders.view' in user.permissionScopes ? 0 : null,
        boughtTonnes: boughtByClient.get(client.id) ? Math.round(boughtByClient.get(client.id)!.tonnes * 1000) / 1000 : 'orders.view' in user.permissionScopes ? 0 : null,
        paid: seesFinance ? legalEntityIds.reduce((sum, id) => sum + (paidByLegalEntity.get(id) ?? 0), 0) : null,
        // the client's credit limits added up over its legal entities; null — none set (or not visible)
        creditLimit:
          seesFinance && legalEntityIds.some((id) => limitByLegalEntity.has(id))
            ? legalEntityIds.reduce((sum, id) => sum.add(limitByLegalEntity.get(id) ?? zero), zero).toNumber()
            : null,
        region: client.region,
        assignedManager: client.assignedManager,
        legalEntityCount: client.legalEntities.length,
        outletCount: client._count.outlets,
        debt: seesFinance ? debt.toNumber() : null,
        overdue: seesFinance ? overdue.toNumber() : null,
        bonuses: bonusVisible.has(client.id) ? (bonusesByClient.get(client.id) ?? []) : null,
        daysSinceLastOrder,
        state,
      };
    });

    const filtered = rows.filter(
      (row) => (query.hasDebt === 'true' ? (row.debt ?? 0) > 0 : true) && (query.hasOverdue === 'true' ? (row.overdue ?? 0) > 0 : true),
    );

    // What the region / manager pickers offer: everything this user's clients span, whatever
    // the filters currently applied (otherwise picking one region would empty the other picker).
    const everyVisible = await this.prisma.client.findMany({
      where: { organizationId, ...buildScopeWhere(user, 'clients.view', OWNER_REGION_FIELDS) },
      select: { region: { select: { id: true, name: true } }, assignedManager: { select: { id: true, fullName: true } } },
    });
    const byName = <T extends { id: string }>(items: T[], nameOf: (item: T) => string) =>
      [...new Map(items.map((item) => [item.id, item])).values()].sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'ru'));

    // "all": the whole list at once — the screen filters and sorts by every column itself
    const pageSize = query.pageSize === 'all' ? Math.max(filtered.length, 1) : Math.min(positiveInt(query.pageSize, DEFAULT_PAGE_SIZE), MAX_PAGE_SIZE);
    const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
    const page = Math.min(positiveInt(query.page, 1), pageCount);

    return {
      items: filtered.slice((page - 1) * pageSize, page * pageSize),
      total: filtered.length,
      page,
      pageSize,
      pageCount,
      totals: {
        legalEntities: filtered.reduce((sum, row) => sum + row.legalEntityCount, 0),
        outlets: filtered.reduce((sum, row) => sum + row.outletCount, 0),
      },
      filters: {
        regions: byName(everyVisible.map((c) => c.region), (r) => r.name),
        managers: byName(everyVisible.map((c) => c.assignedManager), (m) => m.fullName),
      },
    };
  }
}
