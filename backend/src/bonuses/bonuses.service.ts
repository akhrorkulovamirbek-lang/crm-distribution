import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { buildScopeWhere } from '../permissions/permission-scope.helper.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { Prisma } from '../generated/prisma/client.js';
import { CreateBonusOperationDto, type BonusOperationType } from './dto/create-bonus-operation.dto.js';

/** §10 scope for bonuses follows the client they belong to. */
const CLIENT_SCOPE_FIELDS = { ownerField: 'assignedManagerId', regionField: 'regionId' } as const;

/** The catalog has one permission per kind of operation (§9). "Истечение" has no code of its
 * own — it removes bonuses just like a write-off, so it reuses that permission. */
const TYPE_PERMISSION: Record<BonusOperationType, string> = {
  ACCRUAL: 'bonuses.accrue',
  USE: 'bonuses.use',
  ADJUSTMENT: 'bonuses.adjust',
  WRITE_OFF: 'bonuses.writeoff',
  EXPIRATION: 'bonuses.writeoff',
};

const WITH_RELATIONS = {
  legalEntity: { select: { id: true, name: true } },
  relatedOrder: { select: { id: true, orderNumber: true } },
} as const;

@Injectable()
export class BonusesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** §60: one row per client + unit — §39: different units are never merged into one balance. */
  async listAllBalances(user: AuthenticatedUser) {
    const where = {
      organizationId: user.organizationId,
      client: buildScopeWhere(user, 'bonuses.view', CLIENT_SCOPE_FIELDS),
    };

    const [balances, lastOperations] = await Promise.all([
      this.prisma.bonusTransaction.groupBy({ by: ['clientId', 'unit'], where, _sum: { quantity: true } }),
      this.prisma.bonusTransaction.findMany({
        where,
        distinct: ['clientId', 'unit'],
        orderBy: { createdAt: 'desc' },
        select: { clientId: true, unit: true, type: true, quantity: true, createdAt: true },
      }),
    ]);

    const clients = await this.prisma.client.findMany({
      where: { id: { in: balances.map((b) => b.clientId) } },
      select: { id: true, name: true },
    });
    const clientNames = new Map(clients.map((c) => [c.id, c.name]));
    const lastByKey = new Map(lastOperations.map((op) => [`${op.clientId}|${op.unit}`, op]));

    return balances
      .map((b) => {
        const last = lastByKey.get(`${b.clientId}|${b.unit}`);
        return {
          clientId: b.clientId,
          clientName: clientNames.get(b.clientId) ?? '',
          unit: b.unit,
          balance: b._sum.quantity ?? new Prisma.Decimal(0),
          lastOperation: last ? { type: last.type, quantity: last.quantity, createdAt: last.createdAt } : null,
        };
      })
      .sort((a, b) => a.clientName.localeCompare(b.clientName, 'ru') || a.unit.localeCompare(b.unit, 'ru'));
  }

  async getClientBalances(user: AuthenticatedUser, clientId: string) {
    await this.assertClientAccessible(user, clientId, 'bonuses.view');
    const balances = await this.prisma.bonusTransaction.groupBy({
      by: ['unit'],
      where: { clientId },
      _sum: { quantity: true },
      orderBy: { unit: 'asc' },
    });
    return balances.map((b) => ({ unit: b.unit, balance: b._sum.quantity ?? new Prisma.Decimal(0) }));
  }

  async listTransactions(user: AuthenticatedUser, clientId: string) {
    await this.assertClientAccessible(user, clientId, 'bonuses.view');
    const transactions = await this.prisma.bonusTransaction.findMany({
      where: { clientId },
      include: WITH_RELATIONS,
      orderBy: { createdAt: 'desc' },
    });

    const authors = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(transactions.map((t) => t.createdByUserId))] } },
      select: { id: true, fullName: true },
    });
    const authorNames = new Map(authors.map((a) => [a.id, a.fullName]));

    return transactions.map((t) => ({ ...t, createdByName: authorNames.get(t.createdByUserId) ?? null }));
  }

  /** §40: every change to a bonus balance is one appended operation — nothing is ever edited. */
  async create(user: AuthenticatedUser, dto: CreateBonusOperationDto) {
    const permission = TYPE_PERMISSION[dto.type];
    if (!(permission in user.permissionScopes)) {
      throw new ForbiddenException(`Недостаточно прав: требуется "${permission}"`);
    }
    await this.assertClientAccessible(user, dto.clientId, permission);

    if (dto.type !== 'ADJUSTMENT' && dto.quantity < 0) {
      throw new BadRequestException('Количество должно быть положительным');
    }

    if (dto.legalEntityId) {
      const legalEntity = await this.prisma.legalEntity.findFirst({
        where: { id: dto.legalEntityId, clientId: dto.clientId },
      });
      if (!legalEntity) throw new BadRequestException('Юридическое лицо не принадлежит клиенту');
    }

    if (dto.relatedOrderId) {
      const order = await this.prisma.order.findFirst({
        where: { id: dto.relatedOrderId, clientId: dto.clientId, organizationId: user.organizationId },
      });
      if (!order) throw new BadRequestException('Заказ не принадлежит клиенту');
    }

    // "Тонна" and "тонна " must land in the same balance (§39 is about genuinely different units).
    const unit = dto.unit.trim().toLowerCase();
    if (!unit) throw new BadRequestException('Укажите единицу измерения');

    const magnitude = new Prisma.Decimal(dto.quantity);
    const signedQuantity = dto.type === 'ACCRUAL' || dto.type === 'ADJUSTMENT' ? magnitude : magnitude.neg();

    const transaction = await this.prisma.$transaction(async (tx) => {
      if (signedQuantity.isNegative()) {
        // Serialises concurrent operations on the same balance, so two simultaneous "use" requests
        // can't both pass the check below and overdraw it.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`bonus:${dto.clientId}:${unit}`}))::text`;

        const current = await tx.bonusTransaction.aggregate({
          where: { clientId: dto.clientId, unit },
          _sum: { quantity: true },
        });
        const balance = current._sum.quantity ?? new Prisma.Decimal(0);
        if (balance.add(signedQuantity).isNegative()) {
          throw new BadRequestException(`Недостаточно бонусов: на балансе ${balance.toString()} ${unit}`);
        }
      }

      return tx.bonusTransaction.create({
        data: {
          organizationId: user.organizationId,
          clientId: dto.clientId,
          legalEntityId: dto.legalEntityId,
          unit,
          type: dto.type,
          quantity: signedQuantity,
          relatedOrderId: dto.relatedOrderId,
          reason: dto.reason,
          comment: dto.comment,
          createdByUserId: user.id,
        },
        include: WITH_RELATIONS,
      });
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'CREATE',
      resource: 'BonusTransaction',
      resourceId: transaction.id,
      after: transaction,
    });

    return transaction;
  }

  private async assertClientAccessible(user: AuthenticatedUser, clientId: string, permissionCode: string) {
    const client = await this.prisma.client.findFirst({
      where: {
        id: clientId,
        organizationId: user.organizationId,
        ...buildScopeWhere(user, permissionCode, CLIENT_SCOPE_FIELDS),
      },
      select: { id: true },
    });
    if (!client) throw new NotFoundException('Клиент не найден');
  }
}
