import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { addDays, dayKey, endOfDay, startOfDay } from '../common/period.js';
import { tonnesOf } from '../common/units.js';
import { ClientsService } from './clients.service.js';
import { BulkClientPriceDto, DayClientPricesDto, MONTH_PATTERN, SetClientPriceDto, SetSalesPlanDto } from './dto/client-terms.dto.js';
import { OWNER_REGION_FIELDS, buildScopeWhere } from '../permissions/permission-scope.helper.js';

/** "2026-11" → its first and last calendar day. */
function monthDays(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  return { from: `${month}-01`, to: addDays(next, -1) };
}

function previousMonths(count: number, from = dayKey(new Date()).slice(0, 7)): string[] {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number);
  for (let i = 0; i < count; i++) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

/** What is agreed with one client: their own prices and their monthly sales plan. */
@Injectable()
export class ClientTermsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly clients: ClientsService,
  ) {}

  /** The client's price for each product on `at` (default now), by product id — what an order line
   * defaults to. Of the periods covering that day, the one that started last wins. Products
   * without a price of their own on that day are not in the map (they take the price list). */
  async currentPrices(clientId: string, at = new Date()): Promise<Map<string, Prisma.Decimal>> {
    const rows = await this.prisma.clientPrice.findMany({
      where: { clientId, effectiveFrom: { lte: at }, OR: [{ validTo: null }, { validTo: { gte: at } }] },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
    const map = new Map<string, Prisma.Decimal>();
    const seen = new Set<string>();
    for (const r of rows) {
      if (seen.has(r.productId)) continue;
      seen.add(r.productId);
      if (r.price !== null) map.set(r.productId, r.price);
    }
    return map;
  }

  /** Every product on sale with the price-list price and the client's price today. */
  async prices(user: AuthenticatedUser, clientId: string) {
    await this.clients.findOne(user, clientId); // tenant + §10 scope
    const products = await this.prisma.product.findMany({
      where: { organizationId: user.organizationId, status: 'ACTIVE', kind: 'FINISHED' },
      include: { prices: { orderBy: { effectiveFrom: 'desc' }, take: 1 } },
      orderBy: { name: 'asc' },
    });
    const today = await this.currentPrices(clientId);
    return products.map((p) => ({
      productId: p.id,
      name: p.name,
      sku: p.sku,
      unit: p.unit,
      listPrice: p.prices[0]?.price.toNumber() ?? null,
      clientPrice: today.get(p.id)?.toNumber() ?? null,
      since: null as Date | null,
    }));
  }

  /** Price periods, newest first — of one client, one product, or everything the user may see. */
  async periods(user: AuthenticatedUser, filters: { clientId?: string; productId?: string }) {
    const rows = await this.prisma.clientPrice.findMany({
      where: {
        organizationId: user.organizationId,
        ...(filters.clientId ? { clientId: filters.clientId } : {}),
        ...(filters.productId ? { productId: filters.productId } : {}),
      },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      take: 2000,
    });
    const visibleClients = await this.prisma.client.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.clientId))] }, organizationId: user.organizationId, ...buildScopeWhere(user, 'clients.view', OWNER_REGION_FIELDS) },
      select: { id: true, name: true },
    });
    const clientName = new Map(visibleClients.map((c) => [c.id, c.name]));
    const products = await this.prisma.product.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.productId))] } },
      select: { id: true, name: true, unit: true },
    });
    const productOf = new Map(products.map((p) => [p.id, p]));
    const now = new Date();
    return rows
      .filter((r) => clientName.has(r.clientId))
      .map((r) => ({
        id: r.id,
        clientId: r.clientId,
        clientName: clientName.get(r.clientId)!,
        productId: r.productId,
        productName: productOf.get(r.productId)?.name ?? '',
        unit: productOf.get(r.productId)?.unit ?? '',
        price: r.price?.toNumber() ?? null,
        from: dayKey(r.effectiveFrom),
        to: r.validTo ? dayKey(r.validTo) : null,
        comment: r.comment,
        state: r.effectiveFrom > now ? 'future' : r.validTo && r.validTo < now ? 'past' : 'active',
      }));
  }

  /** One price for one product, for several clients, over a period. */
  async setBulk(user: AuthenticatedUser, dto: BulkClientPriceDto) {
    if (dto.to && dto.to < dto.from) throw new BadRequestException('Конец периода раньше начала');
    const product = await this.prisma.product.findFirst({ where: { id: dto.productId, organizationId: user.organizationId } });
    if (!product) throw new NotFoundException('Товар не найден');
    if (product.kind === 'RAW') throw new BadRequestException('Сырьё не продаётся — цена для него не нужна');
    const ids = [...new Set(dto.clientIds)];
    const clients = await this.prisma.client.findMany({
      where: { id: { in: ids }, organizationId: user.organizationId, ...buildScopeWhere(user, 'clients.view', OWNER_REGION_FIELDS) },
      select: { id: true },
    });
    if (clients.length !== ids.length) throw new NotFoundException('Часть клиентов не найдена');

    const from = startOfDay(dto.from);
    const to = dto.to ? endOfDay(dto.to) : null;
    const created = await this.prisma.$transaction(
      ids.map((clientId) =>
        this.prisma.clientPrice.create({
          data: {
            organizationId: user.organizationId,
            clientId,
            productId: product.id,
            price: dto.price ?? null,
            effectiveFrom: from,
            validTo: to,
            comment: dto.comment?.trim() || null,
            createdByUserId: user.id,
          },
        }),
      ),
    );
    for (const row of created) {
      await this.audit.record({ organizationId: user.organizationId, userId: user.id, action: 'CREATE', resource: 'ClientPrice', resourceId: row.id, after: row });
    }
    return { created: created.length };
  }

  /** The day's price table: every direct client (a dealer's customers buy at the dealer's price)
   * × every product on sale, with the price in force now and the day it was entered. */
  async dayTable(user: AuthenticatedUser) {
    const now = new Date();
    const [products, clients] = await Promise.all([
      this.prisma.product.findMany({
        where: { organizationId: user.organizationId, status: 'ACTIVE', kind: 'FINISHED' },
        include: { prices: { orderBy: { effectiveFrom: 'desc' }, take: 1 } },
        orderBy: { name: 'asc' },
      }),
      this.prisma.client.findMany({
        where: { organizationId: user.organizationId, status: 'ACTIVE', dealerId: null, ...buildScopeWhere(user, 'clients.view', OWNER_REGION_FIELDS) },
        select: { id: true, name: true, clientType: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    const rows = await this.prisma.clientPrice.findMany({
      where: {
        organizationId: user.organizationId,
        clientId: { in: clients.map((c) => c.id) },
        effectiveFrom: { lte: now },
        OR: [{ validTo: null }, { validTo: { gte: now } }],
      },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
    const current = new Map<string, { price: number | null; since: string }>();
    for (const r of rows) {
      const key = `${r.clientId}|${r.productId}`;
      if (!current.has(key)) current.set(key, { price: r.price?.toNumber() ?? null, since: dayKey(r.effectiveFrom) });
    }
    return {
      today: dayKey(now),
      products: products.map((p) => ({
        id: p.id,
        name: p.name,
        listPrice: p.prices[0]?.price.toNumber() ?? null,
        listSince: p.prices[0] ? dayKey(p.prices[0].effectiveFrom) : null,
      })),
      clients: clients.map((c) => ({
        id: c.id,
        name: c.name,
        clientType: c.clientType,
        prices: Object.fromEntries(products.map((p) => [p.id, current.get(`${c.id}|${p.id}`) ?? null])),
      })),
    };
  }

  /** Saves the day's prices: each cell starts today and holds until the next entry. Typing a
   * price again the same day replaces that day's entry instead of piling rows up. */
  async setDay(user: AuthenticatedUser, dto: DayClientPricesDto) {
    const clientIds = [...new Set(dto.items.map((i) => i.clientId))];
    const productIds = [...new Set(dto.items.map((i) => i.productId))];
    const [clients, products] = await Promise.all([
      this.prisma.client.findMany({
        where: { id: { in: clientIds }, organizationId: user.organizationId, ...buildScopeWhere(user, 'clients.view', OWNER_REGION_FIELDS) },
        select: { id: true },
      }),
      this.prisma.product.findMany({ where: { id: { in: productIds }, organizationId: user.organizationId, kind: 'FINISHED' }, select: { id: true } }),
    ]);
    if (clients.length !== clientIds.length) throw new NotFoundException('Часть клиентов не найдена');
    if (products.length !== productIds.length) throw new NotFoundException('Часть товаров не найдена');

    const from = startOfDay(dayKey(new Date()));
    const created = await this.prisma.$transaction(async (tx) => {
      const out = [];
      for (const item of dto.items) {
        await tx.clientPrice.deleteMany({ where: { clientId: item.clientId, productId: item.productId, effectiveFrom: from, validTo: null } });
        out.push(
          await tx.clientPrice.create({
            data: {
              organizationId: user.organizationId,
              clientId: item.clientId,
              productId: item.productId,
              price: item.price ?? null,
              effectiveFrom: from,
              validTo: null,
              createdByUserId: user.id,
            },
          }),
        );
      }
      return out;
    });
    for (const row of created) {
      await this.audit.record({ organizationId: user.organizationId, userId: user.id, action: 'CREATE', resource: 'ClientPrice', resourceId: row.id, after: row });
    }
    return { saved: created.length };
  }

  async setPrice(user: AuthenticatedUser, clientId: string, dto: SetClientPriceDto) {
    await this.clients.findOne(user, clientId);
    return this.setBulk(user, { clientIds: [clientId], productId: dto.productId, price: dto.price ?? null, from: dayKey(new Date()) });
  }

  /** Removes a period entered by mistake. The audit log keeps what it was. */
  async deletePeriod(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.clientPrice.findFirst({ where: { id, organizationId: user.organizationId } });
    if (!row) throw new NotFoundException('Цена не найдена');
    await this.prisma.clientPrice.delete({ where: { id } });
    await this.audit.record({ organizationId: user.organizationId, userId: user.id, action: 'DELETE', resource: 'ClientPrice', resourceId: id, before: row });
    return { ok: true };
  }

  /** The last `months` months (this one first): plan and fact. Fact = what was shipped to the
   * client in that month, tonnes and value. */
  async plans(user: AuthenticatedUser, clientId: string, months = 6) {
    await this.clients.findOne(user, clientId);
    const list = previousMonths(Math.min(Math.max(months, 1), 24));
    const oldest = monthDays(list[list.length - 1]).from;
    const plans = await this.prisma.salesPlan.findMany({ where: { clientId, month: { in: list } } });
    const byMonth = new Map(plans.map((p) => [p.month, p]));

    const shipped = await this.prisma.shipmentItem.findMany({
      where: { shipment: { shippedAt: { gte: startOfDay(oldest), lte: endOfDay(dayKey(new Date())) }, order: { clientId } } },
      select: { quantity: true, orderItem: { select: { unit: true, price: true, product: { select: { name: true } } } }, shipment: { select: { shippedAt: true } } },
    });
    const fact = new Map<string, { tonnes: number; amount: number }>();
    for (const s of shipped) {
      const month = dayKey(s.shipment.shippedAt).slice(0, 7);
      const f = fact.get(month) ?? { tonnes: 0, amount: 0 };
      f.tonnes += tonnesOf(s.quantity, s.orderItem.unit, s.orderItem.product.name);
      f.amount += s.quantity.mul(s.orderItem.price).toNumber();
      fact.set(month, f);
    }

    return list.map((month) => {
      const plan = byMonth.get(month);
      const f = fact.get(month) ?? { tonnes: 0, amount: 0 };
      const planTonnes = plan?.tonnes.toNumber() ?? null;
      return {
        month,
        planTonnes,
        planAmount: plan?.amount?.toNumber() ?? null,
        comment: plan?.comment ?? null,
        factTonnes: Math.round(f.tonnes * 1000) / 1000,
        factAmount: Math.round(f.amount * 100) / 100,
        percent: planTonnes ? Math.round((f.tonnes / planTonnes) * 1000) / 10 : null,
      };
    });
  }

  async setPlan(user: AuthenticatedUser, clientId: string, month: string, dto: SetSalesPlanDto) {
    if (!MONTH_PATTERN.test(month)) throw new BadRequestException('Месяц в виде ГГГГ-ММ');
    await this.clients.findOne(user, clientId);
    const before = await this.prisma.salesPlan.findUnique({ where: { clientId_month: { clientId, month } } });
    const plan = await this.prisma.salesPlan.upsert({
      where: { clientId_month: { clientId, month } },
      create: {
        organizationId: user.organizationId,
        clientId,
        month,
        tonnes: dto.tonnes,
        amount: dto.amount ?? null,
        comment: dto.comment?.trim() || null,
        updatedByUserId: user.id,
      },
      update: { tonnes: dto.tonnes, amount: dto.amount ?? null, comment: dto.comment?.trim() || null, updatedByUserId: user.id },
    });
    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: before ? 'UPDATE' : 'CREATE',
      resource: 'SalesPlan',
      resourceId: plan.id,
      before: before ?? undefined,
      after: plan,
    });
    return plan;
  }
}
