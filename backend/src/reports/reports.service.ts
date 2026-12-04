import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { FinanceService } from '../finance/finance.service.js';
import { StockService } from '../stock/stock.service.js';
import { buildScopeWhere } from '../permissions/permission-scope.helper.js';
import { Prisma } from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { dayKey, formatDate, formatDateTime, parsePeriod, type Period } from '../common/period.js';
import { buildSpreadsheet, type CellValue, type SpreadsheetFormat } from '../common/spreadsheet.js';
import { buildReportWorkbook } from '../common/report-workbook.js';
import { APPROVAL_TYPE_LABELS, STOCK_MOVEMENT_LABELS, label } from '../common/labels.js';
import { SALES_GROUPINGS, SalesStatsService, type SalesGroupBy } from './sales-stats.service.js';
import { tonnesOf } from '../common/units.js';
import { DailyMonitorService, type MonitorClientRow, type MonitorData } from './daily-monitor.service.js';

export type ReportColumnType = 'text' | 'number' | 'money' | 'date' | 'datetime';

export interface ReportColumn {
  key: string;
  label: string;
  type: ReportColumnType;
}

type ReportValue = string | number | null;
type ReportRow = Record<string, ReportValue>;

export interface ReportResult {
  key: string;
  title: string;
  /** null for "as of now" reports (debts, stocks) that have no period. */
  period: { from: string; to: string } | null;
  columns: ReportColumn[];
  rows: ReportRow[];
  /** §62 "итоговые показатели" — values for some of the columns, shown as the last row. */
  totals: ReportRow | null;
  /** Key facts shown above the table (on screen and in Excel): «Клиент», «Итого», «Баланс». */
  summary?: { label: string; value: string }[];
  /** Who issues the report — the printed version's letterhead. */
  organizationName?: string;
}

export interface ReportParams {
  from?: string;
  to?: string;
  groupBy?: string;
  clientId?: string;
  supplierId?: string;
}

interface ReportDefinition {
  key: string;
  title: string;
  group: 'Продажи' | 'Финансы' | 'Склад' | 'Бонусы' | 'Согласования';
  permission: string;
  usesPeriod: boolean;
  groupByOptions?: { value: string; label: string }[];
  /** Reachable by URL but left out of the picker. */
  hiddenFromList?: boolean;
  /** One date ("на дату", sent as `to`) instead of a from–to period. */
  usesDay?: boolean;
  /** Its own Excel layout instead of the generic one-table export. */
  workbook?(user: AuthenticatedUser, params: ReportParams): Promise<{ buffer: Buffer; fileName: string }>;
  /** Asks for one client (`clientId`). */
  usesClient?: boolean;
  /** Asks for one supplier (`supplierId`). */
  usesSupplier?: boolean;
  /** May return its own `title` (e.g. with the client's name in it). */
  run(user: AuthenticatedUser, params: ReportParams): Promise<Omit<ReportResult, 'key' | 'title'> & { title?: string }>;
}

const ORDER_SCOPE_FIELDS = { ownerField: 'assignedManagerId', regionField: 'regionId' } as const;

/** "2026-10-17" → "17.10.2026" */
const dmy = (day: string) => day.split('-').reverse().join('.');

const CLIENT_SCOPE_FIELDS = { ownerField: 'assignedManagerId', regionField: 'regionId' } as const;

const SALES_GROUP_LABELS: Record<SalesGroupBy, string> = {
  day: 'День',
  client: 'Клиент',
  manager: 'Менеджер',
  region: 'Регион',
  product: 'Товар',
};

const text = (key: string, columnLabel: string): ReportColumn => ({ key, label: columnLabel, type: 'text' });
const number = (key: string, columnLabel: string): ReportColumn => ({ key, label: columnLabel, type: 'number' });
const money = (key: string, columnLabel: string): ReportColumn => ({ key, label: columnLabel, type: 'money' });

const sum = (rows: ReportRow[], key: string): number =>
  rows.reduce((total, row) => total.add((row[key] as number | null) ?? 0), new Prisma.Decimal(0)).toNumber();

const periodOf = (period: Period) => ({ from: period.fromDay, to: period.toDay });

/** §62/§80. Every report has the same shape (columns + rows + totals), so one table on the
 * frontend and one spreadsheet writer serve all of them. Each applies the §10 scope of the
 * permission that guards the matching screen. */
@Injectable()
export class ReportsService {
  private readonly reports: ReportDefinition[];

  constructor(
    private readonly prisma: PrismaService,
    private readonly sales: SalesStatsService,
    private readonly finance: FinanceService,
    private readonly stock: StockService,
    private readonly dailyMonitor: DailyMonitorService,
  ) {
    this.reports = this.buildReports();
  }

  list(user: AuthenticatedUser) {
    return this.reports
      .filter((r) => !r.hiddenFromList && r.permission in user.permissionScopes)
      .map((r) => ({
        key: r.key,
        title: r.title,
        group: r.group,
        usesPeriod: r.usesPeriod,
        usesDay: r.usesDay ?? false,
        usesClient: r.usesClient ?? false,
        usesSupplier: r.usesSupplier ?? false,
        groupByOptions: r.groupByOptions ?? null,
      }));
  }

  async run(user: AuthenticatedUser, key: string, params: ReportParams): Promise<ReportResult> {
    const report = this.reports.find((r) => r.key === key);
    if (!report) throw new NotFoundException(`Отчёт «${key}» не существует`);
    if (!(report.permission in user.permissionScopes)) {
      throw new ForbiddenException(`Недостаточно прав: требуется "${report.permission}"`);
    }
    const result = await report.run(user, params);
    return { key: report.key, ...result, title: result.title ?? report.title, organizationName: await this.organizationName(user) };
  }

  /** §62 "Excel" for any report: the same table, dates and money as a person would read them. */
  async organizationName(user: AuthenticatedUser): Promise<string> {
    const org = await this.prisma.organization.findUnique({ where: { id: user.organizationId }, select: { name: true } });
    return org?.name ?? '';
  }

  /** The report's own Excel layout, if it has one (null: use the generic export). */
  async customWorkbook(user: AuthenticatedUser, key: string, params: ReportParams) {
    const report = this.reports.find((r) => r.key === key);
    if (!report?.workbook) return null;
    if (!(report.permission in user.permissionScopes)) {
      throw new ForbiddenException(`Недостаточно прав: требуется "${report.permission}"`);
    }
    return report.workbook(user, params);
  }

  async toSpreadsheet(result: ReportResult, format: SpreadsheetFormat, user: AuthenticatedUser) {
    const toCell = (column: ReportColumn, value: ReportValue): CellValue => {
      if (typeof value !== 'string') return value;
      // A label sitting in a date column — the "Итого" of a report whose first column is the day.
      if ((column.type === 'date' || column.type === 'datetime') && Number.isNaN(Date.parse(value))) return value;
      if (column.type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split('-').reverse().join('.') : formatDate(new Date(value));
      if (column.type === 'datetime') return formatDateTime(new Date(value));
      return value;
    };
    const toRow = (row: ReportRow) => Object.fromEntries(result.columns.map((c) => [c.key, toCell(c, row[c.key] ?? null)]));

    const suffix = result.period ? ` ${result.period.from} — ${result.period.to}` : ` ${formatDate(new Date())}`;
    if (format === 'xlsx') {
      const buffer = await buildReportWorkbook(
        {
          organizationName: await this.organizationName(user),
          title: result.title,
          periodLine: result.period ? `Период: ${dmy(result.period.from)} — ${dmy(result.period.to)}` : `На ${formatDate(new Date())}`,
          generatedAt: formatDateTime(new Date()),
          summary: result.summary,
        },
        result.columns.map((c) => ({ key: c.key, header: c.label, type: c.type })),
        result.rows.map(toRow) as Record<string, string | number | null>[],
        result.totals ? (toRow(result.totals) as Record<string, string | number | null>) : null,
      );
      return { buffer, fileName: `${result.title}${suffix}.xlsx` };
    }
    const buffer = await buildSpreadsheet(
      format,
      result.title,
      result.columns.map((c) => ({ key: c.key, header: c.label, width: c.type === 'text' ? 30 : 18 })),
      result.rows.map(toRow),
      { totals: result.totals ? toRow(result.totals) : undefined },
    );
    return { buffer, fileName: `${result.title}${suffix}.${format}` };
  }

  // -------------------------------------------------------------------------------------------

  private async salesReport(user: AuthenticatedUser, params: ReportParams, groupBy: SalesGroupBy) {
    const period = parsePeriod(params.from, params.to);
    const groups = await this.sales.aggregate(user, period, groupBy);
    const byProduct = groupBy === 'product';

    const rows: ReportRow[] = groups
      .sort((a, b) => (groupBy === 'day' ? a.key.localeCompare(b.key) : b.ordered.comparedTo(a.ordered)))
      .map((g) => ({
        group: g.label,
        orders: g.orders,
        ...(byProduct ? { orderedQuantity: g.orderedQuantity.toNumber(), unit: g.unit } : {}),
        ordered: g.ordered.toNumber(),
        ...(byProduct ? { shippedQuantity: g.shippedQuantity.toNumber() } : {}),
        shipped: g.shipped.toNumber(),
      }));

    const columns: ReportColumn[] = [
      { key: 'group', label: SALES_GROUP_LABELS[groupBy], type: groupBy === 'day' ? 'date' : 'text' },
      number('orders', 'Заказов'),
      ...(byProduct ? [number('orderedQuantity', 'Заказано, кол-во'), text('unit', 'Ед.')] : []),
      money('ordered', 'Продажи (сумма заказов)'),
      ...(byProduct ? [number('shippedQuantity', 'Отгружено, кол-во')] : []),
      money('shipped', 'Отгружено (сумма)'),
    ];

    return {
      period: periodOf(period),
      columns,
      rows,
      // A multi-product order is counted once per product, so the order count has no meaningful
      // total there; neither do quantities of different products.
      totals: {
        group: 'Итого',
        orders: byProduct ? null : sum(rows, 'orders'),
        ordered: sum(rows, 'ordered'),
        shipped: sum(rows, 'shipped'),
      },
    };
  }

  /** One client, everything in date order: what was taken (grade, packaging, tonnes, truck, price)
   * and what was paid (how), with the debt after every line — the plant's «акт сверки». Built from
   * the money ledger, so the balance is exactly the one on «Долги». */
  private async clientStatementReport(user: AuthenticatedUser, params: ReportParams) {
    const columns: ReportColumn[] = [
      { key: 'date', label: 'Дата', type: 'datetime' },
      text('event', 'Событие'),
      text('legalEntity', 'Юрлицо'),
      text('grade', 'Марка'),
      text('packaging', 'Упаковка'),
      number('tonnes', 'Тоннаж, т'),
      text('vehicle', 'Машина'),
      money('price', 'Цена за т'),
      money('charged', 'Начислено'),
      money('paid', 'Оплачено'),
      text('method', 'Способ оплаты'),
      text('comment', 'Комментарий'),
      money('balance', 'Долг после'),
    ];
    if (!params.clientId) return { period: null, columns, rows: [], totals: null };
    const client = await this.prisma.client.findFirst({
      where: { id: params.clientId, organizationId: user.organizationId, ...buildScopeWhere(user, 'clients.view', CLIENT_SCOPE_FIELDS) },
      select: { name: true, legalEntities: { select: { id: true, name: true } } },
    });
    if (!client) throw new NotFoundException('Клиент не найден');
    const entityName = new Map(client.legalEntities.map((le) => [le.id, le.name]));
    const multiEntity = client.legalEntities.length > 1;

    const txs = await this.prisma.financialTransaction.findMany({
      where: { organizationId: user.organizationId, legalEntityId: { in: client.legalEntities.map((le) => le.id) } },
      orderBy: { createdAt: 'asc' },
    });
    const ids = (resource: string) => txs.filter((t) => t.relatedResource === resource && t.relatedResourceId).map((t) => t.relatedResourceId!);
    const [shipments, payments] = await Promise.all([
      this.prisma.shipment.findMany({
        where: { id: { in: ids('Shipment') } },
        select: {
          id: true,
          shippedAt: true,
          vehicleNumber: true,
          order: { select: { orderNumber: true, packaging: true } },
          items: { select: { quantity: true, orderItem: { select: { unit: true, price: true, product: { select: { name: true } } } } } },
        },
      }),
      this.prisma.payment.findMany({ where: { id: { in: ids('Payment') } }, select: { id: true, paymentDate: true, method: true, comment: true } }),
    ]);
    const shipmentOf = new Map(shipments.map((x) => [x.id, x]));
    const paymentOf = new Map(payments.map((x) => [x.id, x]));
    const EVENT: Record<string, string> = { INITIAL_DEBT: 'Начальный долг', ADJUSTMENT: 'Корректировка', WRITE_OFF: 'Списание долга' };

    type Line = { at: Date; row: ReportRow; delta: number };
    const lines: Line[] = [];
    for (const t of txs) {
      const amount = t.amount.toNumber();
      const base = { legalEntity: multiEntity ? (entityName.get(t.legalEntityId) ?? '') : '', comment: t.comment ?? '' };
      const sh = t.relatedResource === 'Shipment' ? shipmentOf.get(t.relatedResourceId ?? '') : undefined;
      const pay = t.relatedResource === 'Payment' ? paymentOf.get(t.relatedResourceId ?? '') : undefined;
      if (sh) {
        // one line per grade on the truck; the ledger amount is the truck's total
        sh.items.forEach((item, i) => {
          const value = item.quantity.mul(item.orderItem.price).toNumber();
          const tonnes = tonnesOf(item.quantity, item.orderItem.unit, item.orderItem.product.name);
          const charged = i === sh.items.length - 1 ? amount - sh.items.slice(0, -1).reduce((acc, x) => acc + x.quantity.mul(x.orderItem.price).toNumber(), 0) : value;
          lines.push({
            at: sh.shippedAt,
            delta: charged,
            row: {
              ...base,
              event: `Отгрузка · ${sh.order.orderNumber}`,
              grade: item.orderItem.product.name,
              packaging: sh.order.packaging === 'BULK' ? 'россыпь' : sh.order.packaging === 'BAG' ? 'мешки' : '',
              tonnes,
              vehicle: sh.vehicleNumber ?? '',
              price: tonnes > 0 ? Math.round((value / tonnes) * 100) / 100 : item.orderItem.price.toNumber(),
              charged,
              paid: null,
              method: '',
            },
          });
        });
      } else if (pay) {
        lines.push({
          at: pay.paymentDate,
          delta: amount,
          row: { ...base, event: 'Оплата', grade: '', packaging: '', tonnes: null, vehicle: '', price: null, charged: null, paid: -amount, method: pay.method, comment: pay.comment ?? base.comment },
        });
      } else {
        lines.push({
          at: t.createdAt,
          delta: amount,
          row: {
            ...base,
            event: EVENT[t.type] ?? 'Операция',
            grade: '',
            packaging: '',
            tonnes: null,
            vehicle: '',
            price: null,
            charged: amount > 0 ? amount : null,
            paid: amount < 0 ? -amount : null,
            method: '',
          },
        });
      }
    }
    lines.sort((a, b) => a.at.getTime() - b.at.getTime());

    const first = lines[0]?.at;
    const period = parsePeriod(params.from || (first ? dayKey(first) : undefined), params.to);
    let balance = 0;
    for (const l of lines) if (l.at < period.from) balance += l.delta;
    const opening = balance;
    const rows: ReportRow[] = [];
    if (opening !== 0) {
      rows.push({ date: period.from.toISOString(), event: 'Остаток на начало', legalEntity: '', grade: '', packaging: '', tonnes: null, vehicle: '', price: null, charged: null, paid: null, method: '', comment: '', balance: opening });
    }
    for (const l of lines) {
      if (l.at < period.from || l.at > period.to) continue;
      balance += l.delta;
      rows.push({ date: l.at.toISOString(), ...l.row, balance: Math.round(balance * 100) / 100 });
    }
    if (!multiEntity) columns.splice(2, 1);

    const inPeriod = rows.filter((r) => r.event !== 'Остаток на начало');
    const taken = sum(inPeriod, 'charged');
    const paid = sum(inPeriod, 'paid');
    const tonnes = sum(inPeriod, 'tonnes');
    const fmt = (n: number, digits = 0) => n.toLocaleString('ru-RU', { maximumFractionDigits: digits });
    return {
      title: `Отчёт по клиенту: ${client.name}`,
      period: periodOf(period),
      columns,
      rows,
      totals: { event: 'Итого за период', tonnes, charged: taken, paid, balance: Math.round(balance * 100) / 100 },
      summary: [
        { label: 'Взял', value: `${fmt(tonnes, 3)} т на ${fmt(taken)}` },
        { label: 'Оплатил', value: fmt(paid) },
        ...(opening !== 0 ? [{ label: opening < 0 ? 'Предоплата на начало' : 'Долг на начало', value: fmt(Math.abs(opening)) }] : []),
        { label: balance < 0 ? 'Предоплата на конец' : 'Долг на конец', value: fmt(Math.abs(balance)) },
      ],
    };
  }

  /** One supplier, everything in date order: what came in (material, quantity, price) and what we
   * paid (how), with what we owe after every line. */
  private async supplierStatementReport(user: AuthenticatedUser, params: ReportParams) {
    const columns: ReportColumn[] = [
      { key: 'date', label: 'Дата', type: 'datetime' },
      text('event', 'Событие'),
      text('material', 'Что'),
      number('quantity', 'Количество'),
      text('unit', 'Ед.'),
      money('price', 'Цена за ед.'),
      money('received', 'Получили на сумму'),
      money('paid', 'Заплатили'),
      text('method', 'Способ оплаты'),
      text('comment', 'Комментарий'),
      money('balance', 'Мы должны после'),
    ];
    if (!params.supplierId) return { period: null, columns, rows: [], totals: null };
    const supplier = await this.prisma.supplier.findFirst({ where: { id: params.supplierId, organizationId: user.organizationId }, select: { name: true } });
    if (!supplier) throw new NotFoundException('Поставщик не найден');
    const txs = await this.prisma.supplierTransaction.findMany({
      where: { organizationId: user.organizationId, supplierId: params.supplierId },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });
    const products = await this.prisma.product.findMany({
      where: { id: { in: txs.map((t) => t.productId).filter((x): x is string => !!x) } },
      select: { id: true, name: true },
    });
    const productName = new Map(products.map((p) => [p.id, p.name]));
    const METHOD: Record<string, string> = { CASH: 'Наличные', TRANSFER: 'Перечисление', GOODS: 'Цементом' };

    const first = txs[0]?.date;
    const period = parsePeriod(params.from || (first ? dayKey(first) : undefined), params.to);
    let balance = 0;
    for (const t of txs) if (t.date < period.from) balance += t.amount.toNumber();
    const opening = balance;
    const rows: ReportRow[] = [];
    if (opening !== 0) {
      rows.push({ date: period.from.toISOString(), event: 'Остаток на начало', material: '', quantity: null, unit: '', price: null, received: null, paid: null, method: '', comment: '', balance: opening });
    }
    for (const t of txs) {
      if (t.date < period.from || t.date > period.to) continue;
      const amount = t.amount.toNumber();
      balance += amount;
      const qty = t.quantity?.toNumber() ?? null;
      rows.push({
        date: t.date.toISOString(),
        event: t.type === 'PURCHASE' ? 'Приход' : t.type === 'PAYMENT' ? (t.method === 'GOODS' ? 'Оплата цементом' : 'Оплата') : 'Корректировка',
        material: (t.productId ? productName.get(t.productId) : null) ?? t.material ?? '',
        quantity: qty,
        unit: t.unit ? t.unit.replace(/^тонн.*/i, 'т') : '',
        price: t.type === 'PURCHASE' && qty ? Math.round((amount / qty) * 100) / 100 : null,
        received: amount > 0 ? amount : null,
        paid: amount < 0 ? -amount : null,
        method: t.method ? (METHOD[t.method] ?? t.method) : '',
        comment: t.comment ?? '',
        balance: Math.round(balance * 100) / 100,
      });
    }
    const inPeriod = rows.filter((r) => r.event !== 'Остаток на начало');
    const received = sum(inPeriod, 'received');
    const paid = sum(inPeriod, 'paid');
    const fmt = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 0 });
    return {
      title: `Отчёт по поставщику: ${supplier.name}`,
      period: periodOf(period),
      columns,
      rows,
      totals: { event: 'Итого за период', received, paid, balance: Math.round(balance * 100) / 100 },
      summary: [
        { label: 'Получили', value: fmt(received) },
        { label: 'Заплатили', value: fmt(paid) },
        ...(opening !== 0 ? [{ label: opening < 0 ? 'Переплата на начало' : 'Мы должны на начало', value: fmt(Math.abs(opening)) }] : []),
        { label: balance < 0 ? 'Переплата на конец' : 'Мы должны на конец', value: fmt(Math.abs(balance)) },
      ],
    };
  }

  /** Everything one client took from the plant: a row per truck (per product on it), with the
   * grade, навал/мешок, tonnes, truck, price per tonne and sum. Without dates — the whole history. */
  private async clientHistoryReport(user: AuthenticatedUser, params: ReportParams) {
    const columns: ReportColumn[] = [
      { key: 'shippedAt', label: 'Дата', type: 'datetime' },
      text('waybill', 'Накладная'),
      text('orderNumber', 'Заказ'),
      text('legalEntity', 'Юрлицо'),
      text('grade', 'Марка'),
      text('packaging', 'Навал / мешок'),
      number('tonnes', 'Тоннаж, т'),
      text('vehicle', 'Машина'),
      money('pricePerTonne', 'Цена за тонну'),
      money('amount', 'Сумма'),
    ];
    if (!params.clientId) {
      return { period: null, columns, rows: [], totals: null };
    }
    const client = await this.prisma.client.findFirst({
      where: { id: params.clientId, organizationId: user.organizationId },
      select: { name: true, legalEntities: { select: { id: true, name: true, inn: true }, orderBy: { name: 'asc' } } },
    });
    if (!client) throw new NotFoundException('Клиент не найден');
    // no start date chosen: from the client's very first shipment
    const first = params.from
      ? null
      : await this.prisma.shipment.findFirst({
          where: { order: { organizationId: user.organizationId, clientId: params.clientId } },
          orderBy: { shippedAt: 'asc' },
          select: { shippedAt: true },
        });
    const period = parsePeriod(params.from || (first ? dayKey(first.shippedAt) : undefined), params.to);

    const shipments = await this.prisma.shipment.findMany({
      where: {
        shippedAt: { gte: period.from, lte: period.to },
        order: {
          organizationId: user.organizationId,
          clientId: params.clientId,
          ...buildScopeWhere(user, 'orders.view', ORDER_SCOPE_FIELDS),
        },
      },
      select: {
        id: true,
        orderId: true,
        shippedAt: true,
        vehicleNumber: true,
        order: { select: { orderNumber: true, packaging: true, legalEntity: { select: { name: true } } } },
        items: { select: { quantity: true, orderItem: { select: { unit: true, price: true, product: { select: { name: true } } } } } },
      },
      orderBy: { shippedAt: 'desc' },
    });

    // waybill numbers count every shipment of the order, oldest first
    const all = await this.prisma.shipment.findMany({
      where: { orderId: { in: [...new Set(shipments.map((s) => s.orderId))] } },
      select: { id: true, orderId: true },
      orderBy: { shippedAt: 'asc' },
    });
    const seen = new Map<string, number>();
    const waybill = new Map<string, number>();
    for (const s of all) {
      const n = (seen.get(s.orderId) ?? 0) + 1;
      seen.set(s.orderId, n);
      waybill.set(s.id, n);
    }

    const rows: ReportRow[] = [];
    for (const s of shipments) {
      for (const item of s.items) {
        const amount = item.quantity.mul(item.orderItem.price);
        const tonnes = tonnesOf(item.quantity, item.orderItem.unit, item.orderItem.product.name);
        rows.push({
          shippedAt: s.shippedAt.toISOString(),
          waybill: `${s.order.orderNumber}-${waybill.get(s.id) ?? 1}`,
          orderNumber: s.order.orderNumber,
          legalEntity: s.order.legalEntity.name,
          grade: item.orderItem.product.name,
          packaging: s.order.packaging === 'BULK' ? 'Навал' : s.order.packaging === 'BAG' ? 'Мешок' : '',
          tonnes,
          vehicle: s.vehicleNumber ?? '',
          // the price is per the product's unit; per tonne it is the sum over the weight
          pricePerTonne: tonnes > 0 ? Math.round((amount.toNumber() / tonnes) * 100) / 100 : item.orderItem.price.toNumber(),
          amount: amount.toNumber(),
        });
      }
    }

    const totalTonnes = Number(sum(rows, 'tonnes') ?? 0);
    const totalAmount = Number(sum(rows, 'amount') ?? 0);
    const fmt = (n: number, digits = 2) => n.toLocaleString('ru-RU', { maximumFractionDigits: digits });
    const summary = [
      { label: 'Клиент', value: client.name },
      { label: 'Юрлица', value: client.legalEntities.map((le) => `${le.name} (ИНН ${le.inn})`).join(', ') || '—' },
      { label: 'Итого', value: `${rows.length} отгрузок · ${fmt(totalTonnes, 3)} т на ${fmt(totalAmount)}` },
    ];
    // Where the client stands today — only for those allowed to see money owed.
    if ('finance.debt.view' in user.permissionScopes && client.legalEntities.length) {
      let balance = new Prisma.Decimal(0);
      for (const le of client.legalEntities) balance = balance.add(await this.finance.getLegalEntityDebt(this.prisma, le.id));
      const b = balance.toNumber();
      summary.push({ label: 'Баланс сейчас', value: b > 0 ? `долг ${fmt(b)}` : b < 0 ? `предоплата ${fmt(-b)}` : 'расчёты закрыты' });
    }

    return {
      title: `История покупок — ${client.name}`,
      period: periodOf(period),
      columns,
      rows,
      totals: { shippedAt: 'Итого', tonnes: sum(rows, 'tonnes'), amount: sum(rows, 'amount') },
      summary,
    };
  }

  /** Every dealer over the period: plan against fact, money shipped and paid, debt and bonus now.
   * Plan = the monthly plans of the months inside the period; fact = shipments in the period. */
  private async dealersReport(user: AuthenticatedUser, params: ReportParams) {
    const period = parsePeriod(params.from, params.to);
    const dealers = await this.prisma.client.findMany({
      where: { organizationId: user.organizationId, clientType: 'DEALER', ...buildScopeWhere(user, 'clients.view', CLIENT_SCOPE_FIELDS) },
      select: {
        id: true,
        name: true,
        region: { select: { name: true } },
        assignedManager: { select: { fullName: true } },
        legalEntities: { select: { id: true } },
        _count: { select: { dealerClients: true } },
      },
      orderBy: { name: 'asc' },
    });
    const ids = dealers.map((d) => d.id);

    const shipped = await this.prisma.shipmentItem.findMany({
      where: {
        shipment: {
          shippedAt: { gte: period.from, lte: period.to },
          order: { clientId: { in: ids }, organizationId: user.organizationId, ...buildScopeWhere(user, 'orders.view', ORDER_SCOPE_FIELDS) },
        },
      },
      select: {
        quantity: true,
        orderItem: { select: { unit: true, price: true, product: { select: { name: true } } } },
        shipment: { select: { order: { select: { clientId: true } } } },
      },
    });
    const fact = new Map<string, { tonnes: number; amount: number }>();
    for (const s of shipped) {
      const id = s.shipment.order.clientId;
      const f = fact.get(id) ?? { tonnes: 0, amount: 0 };
      f.tonnes += tonnesOf(s.quantity, s.orderItem.unit, s.orderItem.product.name);
      f.amount += s.quantity.mul(s.orderItem.price).toNumber();
      fact.set(id, f);
    }

    const months: string[] = [];
    for (let m = period.fromDay.slice(0, 7); m <= period.toDay.slice(0, 7); ) {
      months.push(m);
      const [y, mm] = m.split('-').map(Number);
      m = mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, '0')}`;
    }
    const plans = await this.prisma.salesPlan.groupBy({ by: ['clientId'], where: { clientId: { in: ids }, month: { in: months } }, _sum: { tonnes: true } });
    const planOf = new Map(plans.map((p) => [p.clientId, p._sum.tonnes?.toNumber() ?? 0]));

    const seesMoney = 'finance.debt.view' in user.permissionScopes;
    const leIds = dealers.flatMap((d) => d.legalEntities.map((le) => le.id));
    const paidRows = seesMoney
      ? await this.prisma.payment.groupBy({ by: ['legalEntityId'], where: { legalEntityId: { in: leIds }, paymentDate: { gte: period.from, lte: period.to } }, _sum: { amount: true } })
      : [];
    const debtRows = seesMoney ? await this.prisma.financialTransaction.groupBy({ by: ['legalEntityId'], where: { legalEntityId: { in: leIds } }, _sum: { amount: true } }) : [];
    const paidByLe = new Map(paidRows.map((r) => [r.legalEntityId, r._sum.amount?.toNumber() ?? 0]));
    const debtByLe = new Map(debtRows.map((r) => [r.legalEntityId, r._sum.amount?.toNumber() ?? 0]));

    const bonusRows =
      'bonuses.view' in user.permissionScopes
        ? await this.prisma.bonusTransaction.groupBy({ by: ['clientId', 'unit'], where: { clientId: { in: ids } }, _sum: { quantity: true } })
        : [];
    const bonusOf = new Map<string, string>();
    for (const b of bonusRows) {
      const value = b._sum.quantity?.toNumber() ?? 0;
      if (!value) continue;
      const text = `${value.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${b.unit}`;
      bonusOf.set(b.clientId, bonusOf.has(b.clientId) ? `${bonusOf.get(b.clientId)}; ${text}` : text);
    }

    const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;
    const rows: ReportRow[] = dealers
      .map((d) => {
        const f = fact.get(d.id) ?? { tonnes: 0, amount: 0 };
        const plan = planOf.get(d.id) ?? 0;
        const sumBy = (m: Map<string, number>) => d.legalEntities.reduce((sum, le) => sum + (m.get(le.id) ?? 0), 0);
        return {
          dealer: d.name,
          region: d.region.name,
          manager: d.assignedManager.fullName,
          subClients: d._count.dealerClients,
          planTonnes: plan || null,
          factTonnes: round(f.tonnes),
          percent: plan ? Math.round((f.tonnes / plan) * 1000) / 10 : null,
          amount: round(f.amount, 2),
          avgPrice: f.tonnes > 0 ? Math.round((f.amount / f.tonnes) * 100) / 100 : null,
          paid: seesMoney ? round(sumBy(paidByLe), 2) : null,
          debt: seesMoney ? round(sumBy(debtByLe), 2) : null,
          bonus: bonusOf.get(d.id) ?? '',
        };
      })
      .sort((a, b) => Number(b.factTonnes) - Number(a.factTonnes));

    const totalPlan = rows.reduce((s, r) => s + Number(r.planTonnes ?? 0), 0);
    const totalFact = rows.reduce((s, r) => s + Number(r.factTonnes ?? 0), 0);
    const totalAmount = rows.reduce((s, r) => s + Number(r.amount ?? 0), 0);
    return {
      period: periodOf(period),
      columns: [
        text('dealer', 'Дилер'),
        text('region', 'Регион'),
        text('manager', 'Менеджер'),
        number('subClients', 'Клиентов у дилера'),
        number('planTonnes', 'План, т'),
        number('factTonnes', 'Факт, т'),
        number('percent', 'Выполнение, %'),
        money('amount', 'Сумма отгрузок'),
        money('avgPrice', 'Средняя цена за т'),
        ...(seesMoney ? [money('paid', 'Оплачено за период'), money('debt', 'Долг сейчас (− предоплата)')] : []),
        text('bonus', 'Бонусы'),
      ],
      rows,
      totals: {
        dealer: 'Итого',
        subClients: sum(rows, 'subClients'),
        planTonnes: totalPlan || null,
        factTonnes: round(totalFact),
        percent: totalPlan ? Math.round((totalFact / totalPlan) * 1000) / 10 : null,
        amount: round(totalAmount, 2),
        avgPrice: totalFact > 0 ? Math.round((totalAmount / totalFact) * 100) / 100 : null,
        ...(seesMoney ? { paid: sum(rows, 'paid'), debt: sum(rows, 'debt') } : {}),
      },
      summary: [
        { label: 'Дилеров', value: String(rows.length) },
        { label: 'Отгружено', value: `${round(totalFact).toLocaleString('ru-RU')} т на ${round(totalAmount, 2).toLocaleString('ru-RU')}` },
        ...(totalPlan ? [{ label: 'План периода', value: `${totalPlan.toLocaleString('ru-RU')} т · выполнено ${Math.round((totalFact / totalPlan) * 1000) / 10}%` }] : []),
      ],
    };
  }

  /** "На дату" of a one-day report: `to`, or today. */
  private reportDay(params: ReportParams): string {
    return parsePeriod(params.to, params.to).toDay;
  }

  /** The on-screen version of the daily monitor: its first sheet as one table, with region
   * subtotals as rows. The Excel file (DailyMonitorService.toWorkbook) has all three sheets. */
  private dailyMonitorReport(data: MonitorData) {
    const g = data.grades;
    const toRow = (r: MonitorClientRow, isClient: boolean): ReportRow => ({
      region: isClient ? r.region : '',
      client: r.client,
      clientType: r.clientType,
      ...Object.fromEntries(g.map((grade) => [`t:${grade.key}`, r.today[grade.key] ?? 0])),
      todayTotal: r.todayTotal,
      ...Object.fromEntries(g.map((grade) => [`m:${grade.key}`, r.month[grade.key] ?? 0])),
      monthTotal: r.monthTotal,
    });
    const rows: ReportRow[] = [];
    for (const region of data.regions) {
      rows.push(...region.clients.map((c) => toRow(c, true)));
      rows.push(toRow(region.subtotal, false));
    }
    const dd = data.day.split('-').reverse().join('.').slice(0, 5);
    return {
      period: { from: data.monthFrom, to: data.day },
      columns: [
        text('region', 'Регион'),
        text('client', 'Клиент'),
        text('clientType', 'Тип'),
        ...g.map((grade) => number(`t:${grade.key}`, `${dd}: ${grade.label}, т`)),
        number('todayTotal', `За ${dd}, т`),
        ...g.map((grade) => number(`m:${grade.key}`, `Месяц: ${grade.label}, т`)),
        number('monthTotal', 'С начала месяца, т'),
      ],
      rows,
      totals: toRow({ ...data.total, client: 'Итого по заводу' }, false),
    };
  }

  /** Who sold how much and when: a row per manager per day, newest day first. */
  private async managersDailyReport(user: AuthenticatedUser, params: ReportParams) {
    const period = parsePeriod(params.from, params.to);
    const rows: ReportRow[] = (await this.sales.managerDaily(user, period))
      .sort((a, b) => b.day.localeCompare(a.day) || a.managerName.localeCompare(b.managerName, 'ru'))
      .map((r) => ({
        day: r.day,
        manager: r.managerName,
        orders: r.orders,
        orderedTonnes: r.orderedTonnes.toNumber(),
        ordered: r.ordered.toNumber(),
        shippedTonnes: r.shippedTonnes.toNumber(),
        shipped: r.shipped.toNumber(),
      }));

    return {
      period: periodOf(period),
      columns: [
        { key: 'day', label: 'День', type: 'date' as const },
        text('manager', 'Менеджер'),
        number('orders', 'Заказов'),
        number('orderedTonnes', 'Продано, тонн'),
        money('ordered', 'Продажи (сумма заказов)'),
        number('shippedTonnes', 'Отгружено, тонн'),
        money('shipped', 'Отгружено (сумма)'),
      ],
      rows,
      totals: {
        day: 'Итого',
        orders: sum(rows, 'orders'),
        orderedTonnes: sum(rows, 'orderedTonnes'),
        ordered: sum(rows, 'ordered'),
        shippedTonnes: sum(rows, 'shippedTonnes'),
        shipped: sum(rows, 'shipped'),
      },
    };
  }

  private async debtsReport(user: AuthenticatedUser, onlyOverdue: boolean) {
    const debts = await this.finance.listDebts(user, { onlyOverdue });
    const rows: ReportRow[] = debts
      .filter((d) => !d.totalDebt.isZero() || !d.overdueDebt.isZero())
      .sort((a, b) => (onlyOverdue ? b.daysOverdue - a.daysOverdue : b.totalDebt.comparedTo(a.totalDebt)))
      .map((d) => ({
        client: d.legalEntity.client.name,
        legalEntity: d.legalEntity.name,
        region: d.legalEntity.client.region.name,
        totalDebt: d.totalDebt.toNumber(),
        overdueDebt: d.overdueDebt.toNumber(),
        daysOverdue: d.daysOverdue,
      }));

    return {
      period: null,
      columns: [
        text('client', 'Клиент'),
        text('legalEntity', 'Юрлицо'),
        text('region', 'Регион'),
        money('totalDebt', 'Общий долг'),
        money('overdueDebt', 'Просрочено'),
        number('daysOverdue', 'Дней просрочки'),
      ],
      rows,
      totals: { client: 'Итого', totalDebt: sum(rows, 'totalDebt'), overdueDebt: sum(rows, 'overdueDebt') },
    };
  }

  private buildReports(): ReportDefinition[] {
    return [
      {
        key: 'sales',
        title: 'Продажи',
        group: 'Продажи',
        permission: 'orders.view',
        usesPeriod: true,
        groupByOptions: [
          { value: 'day', label: 'по дням' },
          { value: 'client', label: 'по клиентам' },
          { value: 'manager', label: 'по менеджерам' },
          { value: 'region', label: 'по регионам' },
          { value: 'product', label: 'по товарам' },
        ],
        run: (user, params) => {
          const groupBy = params.groupBy || 'day';
          if (!(SALES_GROUPINGS as readonly string[]).includes(groupBy)) {
            throw new BadRequestException(`groupBy должен быть одним из: ${SALES_GROUPINGS.join(', ')}`);
          }
          return this.salesReport(user, params, groupBy as SalesGroupBy);
        },
      },
      {
        key: 'products',
        title: 'Продажи по товарам',
        group: 'Продажи',
        permission: 'orders.view',
        usesPeriod: true,
        run: (user, params) => this.salesReport(user, params, 'product'),
      },
      {
        key: 'managers',
        title: 'Продажи по менеджерам',
        group: 'Продажи',
        permission: 'orders.view',
        usesPeriod: true,
        run: (user, params) => this.salesReport(user, params, 'manager'),
      },
      {
        key: 'daily-monitor',
        title: 'Суточный отчёт',
        group: 'Продажи',
        permission: 'orders.view',
        usesPeriod: false,
        usesDay: true,
        run: async (user, params) => this.dailyMonitorReport(await this.dailyMonitor.build(user, this.reportDay(params))),
        workbook: async (user, params) =>
          this.dailyMonitor.toWorkbook(await this.dailyMonitor.build(user, this.reportDay(params)), await this.organizationName(user)),
      },
      {
        key: 'client-statement',
        title: 'Отчёт по клиенту',
        group: 'Финансы',
        permission: 'finance.debt.view',
        usesPeriod: true,
        usesClient: true,
        run: (user, params) => this.clientStatementReport(user, params),
      },
      {
        key: 'supplier-statement',
        title: 'Отчёт по поставщику',
        group: 'Финансы',
        permission: 'suppliers.view',
        usesPeriod: true,
        usesSupplier: true,
        run: (user, params) => this.supplierStatementReport(user, params),
      },
      {
        key: 'client-history',
        title: 'История покупок клиента',
        group: 'Продажи',
        permission: 'orders.view',
        usesPeriod: true,
        usesClient: true,
        run: (user, params) => this.clientHistoryReport(user, params),
      },
      {
        key: 'dealers',
        title: 'Отчёт по дилерам',
        group: 'Продажи',
        permission: 'orders.view',
        usesPeriod: true,
        run: (user, params) => this.dealersReport(user, params),
      },
      {
        key: 'managers-daily',
        title: 'Менеджеры по дням',
        group: 'Продажи',
        permission: 'orders.view',
        usesPeriod: true,
        run: (user, params) => this.managersDailyReport(user, params),
      },
      {
        key: 'debts',
        title: 'Задолженность',
        group: 'Финансы',
        permission: 'finance.debt.view',
        usesPeriod: false,
        run: (user) => this.debtsReport(user, false),
      },
      {
        key: 'overdue',
        title: 'Просроченная задолженность',
        group: 'Финансы',
        permission: 'finance.debt.view',
        usesPeriod: false,
        run: (user) => this.debtsReport(user, true),
      },
      {
        key: 'payments',
        title: 'Оплаты',
        group: 'Финансы',
        permission: 'finance.debt.view',
        usesPeriod: true,
        run: async (user, params) => {
          const period = parsePeriod(params.from, params.to);
          const payments = await this.finance.listPayments(user, { from: period.from, to: period.to });
          const rows: ReportRow[] = payments.map((p) => ({
            paymentDate: p.paymentDate.toISOString(),
            client: p.legalEntity.client.name,
            legalEntity: p.legalEntity.name,
            amount: p.amount.toNumber(),
            method: p.method,
            comment: p.comment,
          }));
          return {
            period: periodOf(period),
            columns: [
              { key: 'paymentDate', label: 'Дата', type: 'datetime' },
              text('client', 'Клиент'),
              text('legalEntity', 'Юрлицо'),
              money('amount', 'Сумма'),
              text('method', 'Способ'),
              text('comment', 'Комментарий'),
            ],
            rows,
            totals: { paymentDate: null, client: `Итого, оплат: ${rows.length}`, amount: sum(rows, 'amount') },
          };
        },
      },
      {
        key: 'stocks',
        title: 'Остатки',
        group: 'Склад',
        permission: 'warehouse.view',
        usesPeriod: false,
        run: async (user) => {
          const stocks = await this.stock.listStocks(user, {});
          const rows: ReportRow[] = stocks
            .map((s) => ({
              warehouse: s.warehouse.name,
              sku: s.product.sku,
              product: s.product.name,
              unit: s.product.unit,
              onHand: s.quantityOnHand.toNumber(),
              reserved: s.quantityReserved.toNumber(),
              available: s.quantityAvailable.toNumber(),
            }))
            .sort((a, b) => a.warehouse.localeCompare(b.warehouse, 'ru') || a.sku.localeCompare(b.sku));
          return {
            period: null,
            columns: [
              text('warehouse', 'Склад'),
              text('sku', 'Артикул'),
              text('product', 'Товар'),
              text('unit', 'Ед.'),
              number('onHand', 'На складе'),
              number('reserved', 'В резерве'),
              number('available', 'Доступно'),
            ],
            rows,
            // Tonnes and bags don't add up, so the only honest total is the number of positions.
            totals: { warehouse: `Позиций: ${rows.length}` },
          };
        },
      },
      {
        key: 'stock-movements',
        title: 'Движения по складу',
        group: 'Склад',
        permission: 'warehouse.view',
        usesPeriod: true,
        run: async (user, params) => {
          const period = parsePeriod(params.from, params.to);
          const movements = await this.prisma.stockMovement.findMany({
            where: {
              warehouse: { organizationId: user.organizationId },
              createdAt: { gte: period.from, lte: period.to },
            },
            select: {
              type: true,
              quantity: true,
              warehouse: { select: { id: true, name: true } },
              product: { select: { id: true, sku: true, name: true, unit: true } },
            },
          });

          interface MovementGroup {
            warehouse: string;
            sku: string;
            product: string;
            type: string;
            unit: string;
            operations: number;
            quantity: Prisma.Decimal;
          }
          const groups = new Map<string, MovementGroup>();
          for (const m of movements) {
            const key = `${m.warehouse.id}|${m.product.id}|${m.type}`;
            const entry = groups.get(key) ?? {
              warehouse: m.warehouse.name,
              sku: m.product.sku,
              product: m.product.name,
              type: label(STOCK_MOVEMENT_LABELS, m.type),
              unit: m.product.unit,
              operations: 0,
              quantity: new Prisma.Decimal(0),
            };
            entry.quantity = entry.quantity.add(m.quantity);
            entry.operations += 1;
            groups.set(key, entry);
          }

          const rows: ReportRow[] = [...groups.values()]
            .sort((a, b) => a.sku.localeCompare(b.sku) || a.type.localeCompare(b.type, 'ru'))
            .map((g) => ({ ...g, quantity: g.quantity.toNumber() }));

          return {
            period: periodOf(period),
            columns: [
              text('warehouse', 'Склад'),
              text('sku', 'Артикул'),
              text('product', 'Товар'),
              text('type', 'Тип движения'),
              number('operations', 'Операций'),
              number('quantity', 'Количество (со знаком)'),
              text('unit', 'Ед.'),
            ],
            rows,
            totals: { warehouse: 'Итого', operations: sum(rows, 'operations') },
          };
        },
      },
      {
        key: 'shipments',
        title: 'Отгрузки',
        group: 'Склад',
        permission: 'orders.view',
        usesPeriod: true,
        run: async (user, params) => {
          const period = parsePeriod(params.from, params.to);
          const shipments = await this.prisma.shipment.findMany({
            where: {
              order: { organizationId: user.organizationId, ...buildScopeWhere(user, 'orders.view', ORDER_SCOPE_FIELDS) },
              shippedAt: { gte: period.from, lte: period.to },
            },
            select: {
              shippedAt: true,
              order: {
                select: { orderNumber: true, client: { select: { name: true } }, warehouse: { select: { name: true } } },
              },
              items: {
                select: { quantity: true, orderItem: { select: { price: true, unit: true, product: { select: { sku: true } } } } },
              },
            },
            orderBy: { shippedAt: 'desc' },
          });

          const rows: ReportRow[] = shipments.map((s) => ({
            shippedAt: s.shippedAt.toISOString(),
            orderNumber: s.order.orderNumber,
            client: s.order.client.name,
            warehouse: s.order.warehouse.name,
            items: s.items.map((i) => `${i.orderItem.product.sku} × ${i.quantity.toString()} ${i.orderItem.unit}`).join('; '),
            amount: s.items
              .reduce((total, i) => total.add(i.orderItem.price.mul(i.quantity)), new Prisma.Decimal(0))
              .toNumber(),
          }));

          return {
            period: periodOf(period),
            columns: [
              { key: 'shippedAt', label: 'Дата', type: 'datetime' },
              text('orderNumber', 'Заказ'),
              text('client', 'Клиент'),
              text('warehouse', 'Склад'),
              text('items', 'Позиции'),
              money('amount', 'Сумма'),
            ],
            rows,
            totals: { shippedAt: null, orderNumber: `Итого, отгрузок: ${rows.length}`, amount: sum(rows, 'amount') },
          };
        },
      },
      {
        key: 'bonuses',
        title: 'Бонусы',
        group: 'Бонусы',
        permission: 'bonuses.view',
        usesPeriod: true,
        run: async (user, params) => {
          const period = parsePeriod(params.from, params.to);
          const transactions = await this.prisma.bonusTransaction.findMany({
            where: {
              organizationId: user.organizationId,
              client: buildScopeWhere(user, 'bonuses.view', CLIENT_SCOPE_FIELDS),
            },
            select: { type: true, quantity: true, unit: true, createdAt: true, client: { select: { id: true, name: true } } },
          });

          const zero = new Prisma.Decimal(0);
          const groups = new Map<string, { client: string; unit: string; balance: Prisma.Decimal; accrued: Prisma.Decimal; used: Prisma.Decimal; writtenOff: Prisma.Decimal }>();
          for (const t of transactions) {
            const key = `${t.client.id}|${t.unit}`;
            const entry = groups.get(key) ?? { client: t.client.name, unit: t.unit, balance: zero, accrued: zero, used: zero, writtenOff: zero };
            entry.balance = entry.balance.add(t.quantity); // the balance is all-time, as of now
            if (t.createdAt >= period.from && t.createdAt <= period.to) {
              if (t.type === 'ACCRUAL') entry.accrued = entry.accrued.add(t.quantity);
              if (t.type === 'USE') entry.used = entry.used.add(t.quantity.abs());
              if (t.type === 'WRITE_OFF' || t.type === 'EXPIRATION') entry.writtenOff = entry.writtenOff.add(t.quantity.abs());
            }
            groups.set(key, entry);
          }

          const rows: ReportRow[] = [...groups.values()]
            .sort((a, b) => a.client.localeCompare(b.client, 'ru') || a.unit.localeCompare(b.unit, 'ru'))
            .map((g) => ({
              client: g.client,
              unit: g.unit,
              balance: g.balance.toNumber(),
              accrued: g.accrued.toNumber(),
              used: g.used.toNumber(),
              writtenOff: g.writtenOff.toNumber(),
            }));

          return {
            period: periodOf(period),
            columns: [
              text('client', 'Клиент'),
              text('unit', 'Единица'),
              number('balance', 'Баланс сейчас'),
              number('accrued', 'Начислено за период'),
              number('used', 'Использовано за период'),
              number('writtenOff', 'Списано / истекло за период'),
            ],
            rows,
            totals: null, // §39: different units are never added together
          };
        },
      },
      {
        key: 'approvals',
        title: 'Согласования',
        group: 'Согласования',
        permission: 'approvals.view',
        usesPeriod: true,
        run: async (user, params) => {
          const period = parsePeriod(params.from, params.to);
          const grouped = await this.prisma.approval.groupBy({
            by: ['type', 'status'],
            where: { organizationId: user.organizationId, createdAt: { gte: period.from, lte: period.to } },
            _count: { _all: true },
          });

          const byType = new Map<string, { total: number; pending: number; approved: number; rejected: number }>();
          for (const g of grouped) {
            const entry = byType.get(g.type) ?? { total: 0, pending: 0, approved: 0, rejected: 0 };
            entry.total += g._count._all;
            if (g.status === 'PENDING') entry.pending += g._count._all;
            if (g.status === 'APPROVED') entry.approved += g._count._all;
            if (g.status === 'REJECTED') entry.rejected += g._count._all;
            byType.set(g.type, entry);
          }

          const rows: ReportRow[] = [...byType.entries()]
            .map(([type, counts]) => ({ type: label(APPROVAL_TYPE_LABELS, type), ...counts }))
            .sort((a, b) => b.total - a.total);

          return {
            period: periodOf(period),
            columns: [
              text('type', 'Тип'),
              number('total', 'Всего'),
              number('pending', 'На рассмотрении'),
              number('approved', 'Одобрено'),
              number('rejected', 'Отклонено'),
            ],
            rows,
            totals: {
              type: 'Итого',
              total: sum(rows, 'total'),
              pending: sum(rows, 'pending'),
              approved: sum(rows, 'approved'),
              rejected: sum(rows, 'rejected'),
            },
          };
        },
      },
    ];
  }
}
