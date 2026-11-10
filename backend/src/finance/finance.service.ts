import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { buildScopeWhere } from '../permissions/permission-scope.helper.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { CreatePaymentDto } from './dto/create-payment.dto.js';
import { CreateDebtAdjustmentDto } from './dto/create-debt-adjustment.dto.js';

type TxOrPrisma = Prisma.TransactionClient | PrismaService;

/** §10 scope for finance follows the client the legal entity belongs to. */
const CLIENT_SCOPE_FIELDS = { ownerField: 'assignedManagerId', regionField: 'regionId' } as const;

/// §30: "Задолженность становится просроченной через 7 календарных дней".
const OVERDUE_DAYS = 7;
const OVERDUE_MS = OVERDUE_DAYS * 24 * 60 * 60 * 1000;

export interface RecordTransactionInput {
  organizationId: string;
  legalEntityId: string;
  type: Prisma.FinancialTransactionCreateInput['type'];
  amount: Prisma.Decimal | number;
  relatedResource?: string;
  relatedResourceId?: string;
  comment?: string;
  createdByUserId?: string;
  /** Backdates the entry — only for debt that genuinely arose earlier (initial-debt import), so
   * §30's aging counts from the real date instead of the day it was typed in. */
  createdAt?: Date;
}

export interface DebtBreakdown {
  legalEntityId: string;
  totalDebt: Prisma.Decimal;
  overdueDebt: Prisma.Decimal;
  daysOverdue: number;
}

@Injectable()
export class FinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** §28: debt is never a stored/editable number, always the sum of this legal entity's ledger. */
  async getLegalEntityDebt(tx: TxOrPrisma, legalEntityId: string): Promise<Prisma.Decimal> {
    const result = await tx.financialTransaction.aggregate({
      where: { legalEntityId },
      _sum: { amount: true },
    });
    return result._sum.amount ?? new Prisma.Decimal(0);
  }

  async recordTransaction(tx: TxOrPrisma, input: RecordTransactionInput) {
    return tx.financialTransaction.create({
      data: {
        organizationId: input.organizationId,
        legalEntityId: input.legalEntityId,
        type: input.type,
        amount: input.amount,
        relatedResource: input.relatedResource,
        relatedResourceId: input.relatedResourceId,
        comment: input.comment,
        createdByUserId: input.createdByUserId,
        createdAt: input.createdAt,
      },
    });
  }

  /** §30: FIFO aging — credits (payments/write-offs/negative adjustments) pay off the *oldest*
   * debits (shipment debt/initial debt/positive adjustments) first. Whatever debit amount is
   * still unpaid after that allocation, and is ≥7 days old, counts as overdue. `daysOverdue` is
   * the age of the oldest still-unpaid overdue debit, matching §30's "количество дней просрочки". */
  async getDebtBreakdown(legalEntityId: string): Promise<DebtBreakdown> {
    const transactions = await this.prisma.financialTransaction.findMany({
      where: { legalEntityId },
      orderBy: { createdAt: 'asc' },
    });

    const totalDebt = transactions.reduce((sum, t) => sum.add(t.amount), new Prisma.Decimal(0));

    let creditPool = transactions
      .filter((t) => t.amount.isNegative())
      .reduce((sum, t) => sum.add(t.amount.abs()), new Prisma.Decimal(0));

    const now = new Date();
    let overdueDebt = new Prisma.Decimal(0);
    let oldestOverdueDate: Date | null = null;

    for (const debit of transactions.filter((t) => t.amount.isPositive())) {
      const applied = Prisma.Decimal.min(debit.amount, creditPool);
      creditPool = creditPool.sub(applied);
      const remaining = debit.amount.sub(applied);
      if (remaining.greaterThan(0) && now.getTime() - debit.createdAt.getTime() >= OVERDUE_MS) {
        overdueDebt = overdueDebt.add(remaining);
        if (!oldestOverdueDate || debit.createdAt < oldestOverdueDate) oldestOverdueDate = debit.createdAt;
      }
    }

    // "Дней просрочки" is days *past* the 7-day due date, not the debt's total age (standard AR
    // aging convention — a 10-day-old debt with a 7-day term is 3 days overdue, not 10).
    const daysOverdue = oldestOverdueDate
      ? Math.floor((now.getTime() - oldestOverdueDate.getTime()) / (24 * 60 * 60 * 1000)) - OVERDUE_DAYS
      : 0;

    return { legalEntityId, totalDebt, overdueDebt, daysOverdue };
  }

  /** The legal entity, if it is in the user's organization and inside their §10 scope for
   * `permissionCode` (finance follows the client the legal entity belongs to). */
  private findScopedLegalEntity(user: AuthenticatedUser, legalEntityId: string, permissionCode: string) {
    return this.prisma.legalEntity.findFirst({
      where: {
        id: legalEntityId,
        client: { organizationId: user.organizationId, ...buildScopeWhere(user, permissionCode, CLIENT_SCOPE_FIELDS) },
      },
    });
  }

  async getDebtForUser(user: AuthenticatedUser, legalEntityId: string): Promise<DebtBreakdown | null> {
    const legalEntity = await this.findScopedLegalEntity(user, legalEntityId, 'finance.debt.view');
    if (!legalEntity) return null;
    return this.getDebtBreakdown(legalEntityId);
  }

  /** §57's screen: debt breakdown per legal entity, optionally filtered. Limited to the clients
   * inside the user's §10 scope for `finance.debt.view`. */
  async listDebts(
    user: AuthenticatedUser,
    filters: { clientId?: string; regionId?: string; assignedManagerId?: string; onlyOverdue?: boolean },
  ) {
    const legalEntities = await this.prisma.legalEntity.findMany({
      where: {
        client: {
          organizationId: user.organizationId,
          ...buildScopeWhere(user, 'finance.debt.view', CLIENT_SCOPE_FIELDS),
          ...(filters.clientId ? { id: filters.clientId } : {}),
          ...(filters.regionId ? { regionId: filters.regionId } : {}),
          ...(filters.assignedManagerId ? { assignedManagerId: filters.assignedManagerId } : {}),
        },
      },
      include: { client: { select: { id: true, name: true, region: { select: { id: true, name: true } } } } },
    });

    const breakdowns = await Promise.all(
      legalEntities.map(async (le) => ({ legalEntity: le, ...(await this.getDebtBreakdown(le.id)) })),
    );

    return filters.onlyOverdue ? breakdowns.filter((b) => b.overdueDebt.greaterThan(0)) : breakdowns;
  }

  async listTransactions(user: AuthenticatedUser, legalEntityId: string) {
    const legalEntity = await this.findScopedLegalEntity(user, legalEntityId, 'finance.debt.view');
    if (!legalEntity) throw new NotFoundException('Юридическое лицо не найдено');
    return this.prisma.financialTransaction.findMany({
      where: { legalEntityId, organizationId: user.organizationId },
      orderBy: { createdAt: 'desc' },
    });
  }

  listPayments(user: AuthenticatedUser, filters: { legalEntityId?: string; from?: Date; to?: Date }) {
    return this.prisma.payment.findMany({
      where: {
        legalEntity: {
          client: {
            organizationId: user.organizationId,
            ...buildScopeWhere(user, 'finance.debt.view', CLIENT_SCOPE_FIELDS),
          },
        },
        ...(filters.legalEntityId ? { legalEntityId: filters.legalEntityId } : {}),
        ...(filters.from || filters.to ? { paymentDate: { gte: filters.from, lte: filters.to } } : {}),
      },
      include: {
        legalEntity: { select: { id: true, name: true, client: { select: { id: true, name: true } } } },
      },
      orderBy: { paymentDate: 'desc' },
    });
  }

  /** §31: a payment reduces overall debt but isn't tied to a specific order — it's just another
   * (negative) ledger entry, allocated against the oldest open debt by getDebtBreakdown's FIFO. */
  async recordPayment(user: AuthenticatedUser, dto: CreatePaymentDto) {
    const legalEntityId = dto.legalEntityId;
    const legalEntity = await this.findScopedLegalEntity(user, legalEntityId, 'finance.payment.create');
    if (!legalEntity) throw new NotFoundException('Юридическое лицо не найдено');

    const payment = await this.prisma.$transaction(async (tx) => {
      const created = await tx.payment.create({
        data: {
          legalEntityId,
          amount: dto.amount,
          method: dto.method,
          paymentDate: dto.paymentDate ? new Date(dto.paymentDate) : undefined,
          comment: dto.comment,
          createdByUserId: user.id,
        },
      });

      await this.recordTransaction(tx, {
        organizationId: user.organizationId,
        legalEntityId,
        type: 'PAYMENT',
        amount: new Prisma.Decimal(dto.amount).negated(),
        relatedResource: 'Payment',
        relatedResourceId: created.id,
        createdByUserId: user.id,
      });

      return created;
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'CREATE',
      resource: 'Payment',
      resourceId: payment.id,
      after: payment,
    });

    return payment;
  }

  /** §100: debt a legal entity already owed before the CRM went live. One per legal entity — a
   * second one would silently double the opening balance (later fixes go through an adjustment). */
  async recordInitialDebt(
    user: AuthenticatedUser,
    input: { legalEntityId: string; amount: number; date?: Date; comment?: string },
  ) {
    const legalEntity = await this.findScopedLegalEntity(user, input.legalEntityId, 'finance.debt.adjust');
    if (!legalEntity) throw new NotFoundException('Юридическое лицо не найдено');

    const existing = await this.prisma.financialTransaction.findFirst({
      where: { legalEntityId: input.legalEntityId, type: 'INITIAL_DEBT' },
    });
    if (existing) throw new BadRequestException('Начальная задолженность по этому юрлицу уже загружена');

    const transaction = await this.recordTransaction(this.prisma, {
      organizationId: user.organizationId,
      legalEntityId: input.legalEntityId,
      type: 'INITIAL_DEBT',
      amount: input.amount,
      comment: input.comment,
      createdByUserId: user.id,
      createdAt: input.date,
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'CREATE',
      resource: 'FinancialTransaction',
      resourceId: transaction.id,
      after: transaction,
    });

    return transaction;
  }

  /** §32: corrections are a new ledger row, never an edit to an existing one. */
  async recordAdjustment(user: AuthenticatedUser, dto: CreateDebtAdjustmentDto) {
    const legalEntity = await this.findScopedLegalEntity(user, dto.legalEntityId, 'finance.debt.adjust');
    if (!legalEntity) throw new NotFoundException('Юридическое лицо не найдено');

    const transaction = await this.recordTransaction(this.prisma, {
      organizationId: user.organizationId,
      legalEntityId: dto.legalEntityId,
      type: 'ADJUSTMENT',
      amount: dto.amount,
      comment: dto.comment,
      createdByUserId: user.id,
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'CREATE',
      resource: 'FinancialTransaction',
      resourceId: transaction.id,
      after: transaction,
    });

    return transaction;
  }
}
