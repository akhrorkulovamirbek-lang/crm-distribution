import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { dayKey, parsePeriod, startOfDay } from '../common/period.js';
import { isCashMethod } from '../common/units.js';
import { CashOperationDto } from './dto/cash.dto.js';

type Account = 'CASH' | 'BANK';

/** One line of the cash book. `amount` is signed: + money in, − money out of `account`. */
export interface CashLine {
  key: string;
  date: Date;
  account: Account;
  kind: 'client_payment' | 'supplier_payment' | 'expense' | 'opening' | 'income' | 'transfer_out' | 'transfer_in';
  title: string;
  counterparty: string;
  amount: number;
  comment: string | null;
  /** id of an own CashOperation — those can be deleted from here; the rest live on their pages */
  operationId: string | null;
  href: string | null;
}

const ACCOUNT_LABEL: Record<Account, string> = { CASH: 'касса', BANK: 'счёт' };

/** Касса: what is in the cash box and on the bank account, and every movement of the plant's
 * money. Most of it is read from where it already lives — client payments, supplier payments,
 * expenses; only opening balances, transfers between box and account, and other income are the
 * Касса's own records. Money paid with cement (GOODS) is not money and is not here. */
@Injectable()
export class CashService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async lines(organizationId: string, until?: Date, since?: Date): Promise<CashLine[]> {
    const date = { ...(since ? { gte: since } : {}), ...(until ? { lte: until } : {}) };
    const out: CashLine[] = [];

    const payments = await this.prisma.payment.findMany({
      where: { paymentDate: date, legalEntity: { client: { organizationId } } },
      select: { id: true, amount: true, paymentDate: true, method: true, comment: true, legalEntity: { select: { name: true, client: { select: { id: true, name: true } } } } },
    });
    for (const p of payments) {
      out.push({
        key: `p${p.id}`,
        date: p.paymentDate,
        account: isCashMethod(p.method) ? 'CASH' : 'BANK',
        kind: 'client_payment',
        title: 'Оплата клиента',
        counterparty: p.legalEntity.client.name,
        amount: p.amount.toNumber(),
        comment: p.comment,
        operationId: null,
        href: `/clients/${p.legalEntity.client.id}`,
      });
    }

    const supplierPayments = await this.prisma.supplierTransaction.findMany({
      where: { organizationId, type: 'PAYMENT', method: { in: ['CASH', 'TRANSFER'] }, date },
      select: { id: true, amount: true, date: true, method: true, comment: true, supplier: { select: { name: true } } },
    });
    for (const s of supplierPayments) {
      out.push({
        key: `s${s.id}`,
        date: s.date,
        account: s.method === 'CASH' ? 'CASH' : 'BANK',
        kind: 'supplier_payment',
        title: 'Оплата поставщику',
        counterparty: s.supplier.name,
        amount: -s.amount.abs().toNumber(),
        comment: s.comment,
        operationId: null,
        href: '/suppliers',
      });
    }

    const expenses = await this.prisma.expense.findMany({
      where: { organizationId, method: { in: ['CASH', 'TRANSFER'] }, date },
      select: { id: true, amount: true, date: true, method: true, category: true, comment: true },
    });
    for (const e of expenses) {
      out.push({
        key: `e${e.id}`,
        date: e.date,
        account: e.method === 'CASH' ? 'CASH' : 'BANK',
        kind: 'expense',
        title: 'Расход',
        counterparty: e.category,
        amount: -e.amount.toNumber(),
        comment: e.comment,
        operationId: null,
        href: '/expenses',
      });
    }

    const ops = await this.prisma.cashOperation.findMany({ where: { organizationId, date } });
    for (const o of ops) {
      const amount = o.amount.toNumber();
      if (o.type === 'TRANSFER' && o.toAccount) {
        const to = o.toAccount as Account;
        const from = o.account as Account;
        const title = `Перевод: ${ACCOUNT_LABEL[from]} → ${ACCOUNT_LABEL[to]}`;
        out.push({ key: `o${o.id}-out`, date: o.date, account: from, kind: 'transfer_out', title, counterparty: '', amount: -amount, comment: o.comment, operationId: o.id, href: null });
        out.push({ key: `o${o.id}-in`, date: o.date, account: to, kind: 'transfer_in', title, counterparty: '', amount, comment: o.comment, operationId: o.id, href: null });
      } else {
        out.push({
          key: `o${o.id}`,
          date: o.date,
          account: o.account as Account,
          kind: o.type === 'OPENING' ? 'opening' : 'income',
          title: o.type === 'OPENING' ? 'Начальный остаток' : 'Прочий приход',
          counterparty: '',
          amount,
          comment: o.comment,
          operationId: o.id,
          href: null,
        });
      }
    }
    return out;
  }

  /** Balances now, and the period's movements with the balance of their account after each. */
  async book(user: AuthenticatedUser, from?: string, to?: string) {
    const period = parsePeriod(from, to);
    const before = await this.lines(user.organizationId, new Date(period.from.getTime() - 1));
    const opening: Record<Account, number> = { CASH: 0, BANK: 0 };
    for (const l of before) opening[l.account] += l.amount;

    const lines = (await this.lines(user.organizationId, period.to, period.from)).sort((a, b) => a.date.getTime() - b.date.getTime());
    const running = { ...opening };
    const rows = lines.map((l) => {
      running[l.account] += l.amount;
      return { ...l, balanceAfter: Math.round(running[l.account] * 100) / 100 };
    });

    const now = await this.lines(user.organizationId);
    const current: Record<Account, number> = { CASH: 0, BANK: 0 };
    for (const l of now) current[l.account] += l.amount;

    const totals = (account: Account) => ({
      opening: Math.round(opening[account] * 100) / 100,
      in: Math.round(rows.filter((r) => r.account === account && r.amount > 0).reduce((s, r) => s + r.amount, 0) * 100) / 100,
      out: Math.round(-rows.filter((r) => r.account === account && r.amount < 0).reduce((s, r) => s + r.amount, 0) * 100) / 100,
      closing: Math.round(running[account] * 100) / 100,
    });

    return {
      period: { from: period.fromDay, to: period.toDay },
      balances: { CASH: Math.round(current.CASH * 100) / 100, BANK: Math.round(current.BANK * 100) / 100 },
      periodTotals: { CASH: totals('CASH'), BANK: totals('BANK') },
      rows: rows.reverse(), // newest first
    };
  }

  async create(user: AuthenticatedUser, dto: CashOperationDto) {
    const toAccount = dto.type === 'TRANSFER' ? (dto.account === 'CASH' ? 'BANK' : 'CASH') : null;
    if (dto.type === 'TRANSFER') {
      // can't move out more than there is
      const all = await this.lines(user.organizationId);
      const have = all.filter((l) => l.account === dto.account).reduce((s, l) => s + l.amount, 0);
      if (have < dto.amount) {
        throw new BadRequestException(`В ${dto.account === 'CASH' ? 'кассе' : 'на счёте'} только ${have.toLocaleString('ru-RU')} — перевести ${dto.amount.toLocaleString('ru-RU')} нельзя`);
      }
    }
    const op = await this.prisma.cashOperation.create({
      data: {
        organizationId: user.organizationId,
        type: dto.type,
        account: dto.account,
        toAccount,
        amount: dto.amount,
        // a past date keeps the time of day out of it: the start of that day in business time
        date: dto.date && dto.date !== dayKey(new Date()) ? startOfDay(dto.date) : new Date(),
        comment: dto.comment?.trim() || null,
        createdByUserId: user.id,
      },
    });
    await this.audit.record({ organizationId: user.organizationId, userId: user.id, action: 'CREATE', resource: 'CashOperation', resourceId: op.id, after: op });
    return op;
  }

  /** Removes an own operation entered by mistake (the audit log keeps it). */
  async remove(user: AuthenticatedUser, id: string) {
    const op = await this.prisma.cashOperation.findFirst({ where: { id, organizationId: user.organizationId } });
    if (!op) throw new NotFoundException('Операция не найдена');
    await this.prisma.cashOperation.delete({ where: { id } });
    await this.audit.record({ organizationId: user.organizationId, userId: user.id, action: 'DELETE', resource: 'CashOperation', resourceId: id, before: op });
    return { ok: true };
  }
}
