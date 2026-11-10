import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { OWNER_REGION_FIELDS, buildScopeWhere } from '../permissions/permission-scope.helper.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';

const PER_KIND = 5;
const MIN_QUERY_LENGTH = 2;
const contains = (q: string) => ({ contains: q, mode: 'insensitive' as const });

/** The search box in the top bar: clients (by name, or by a legal entity's name or ИНН), orders
 * (by number or client) and products (by name or артикул).
 *
 * Each kind is searched only if the user may open that screen, and inside the same §10 scope the
 * screen applies — a search result is never something the user couldn't have found by browsing. */
@Injectable()
export class SearchService {
  constructor(private readonly prisma: PrismaService) {}

  async search(user: AuthenticatedUser, rawQuery: string | undefined) {
    const q = (rawQuery ?? '').trim();
    if (q.length < MIN_QUERY_LENGTH) return { clients: [], orders: [], products: [] };

    const can = (code: string) => code in user.permissionScopes;
    const organizationId = user.organizationId;

    const clients = can('clients.view')
      ? await this.prisma.client.findMany({
          where: {
            organizationId,
            ...buildScopeWhere(user, 'clients.view', OWNER_REGION_FIELDS),
            OR: [{ name: contains(q) }, { legalEntities: { some: { OR: [{ name: contains(q) }, { inn: contains(q) }] } } }],
          },
          select: { id: true, name: true, region: { select: { name: true } } },
          orderBy: { name: 'asc' },
          take: PER_KIND,
        })
      : [];

    const orders = can('orders.view')
      ? await this.prisma.order.findMany({
          where: {
            organizationId,
            ...buildScopeWhere(user, 'orders.view', OWNER_REGION_FIELDS),
            OR: [{ orderNumber: contains(q) }, { client: { name: contains(q) } }, { legalEntity: { name: contains(q) } }],
          },
          select: { id: true, orderNumber: true, status: true, client: { select: { name: true } } },
          orderBy: { createdAt: 'desc' },
          take: PER_KIND,
        })
      : [];

    const products = can('products.view')
      ? await this.prisma.product.findMany({
          where: { organizationId, OR: [{ name: contains(q) }, { sku: contains(q) }] },
          select: { id: true, sku: true, name: true },
          orderBy: { name: 'asc' },
          take: PER_KIND,
        })
      : [];

    return {
      clients: clients.map((c) => ({ id: c.id, name: c.name, region: c.region.name })),
      orders: orders.map((o) => ({ id: o.id, orderNumber: o.orderNumber, status: o.status, clientName: o.client.name })),
      products,
    };
  }
}
