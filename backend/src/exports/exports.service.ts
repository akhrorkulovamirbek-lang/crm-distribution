import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ClientsService } from '../clients/clients.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { ProductsService } from '../products/products.service.js';
import { StockService } from '../stock/stock.service.js';
import { FinanceService } from '../finance/finance.service.js';
import { BonusesService } from '../bonuses/bonuses.service.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { buildScopeWhere } from '../permissions/permission-scope.helper.js';
import { Prisma } from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { buildSpreadsheet, type CellValue, type SheetColumn, type SpreadsheetFormat } from '../common/spreadsheet.js';
import { formatDate, formatDateTime, parsePeriod } from '../common/period.js';
import {
  ACTIVE_ARCHIVED_LABELS,
  APPROVAL_STATUS_LABELS,
  APPROVAL_TYPE_LABELS,
  BONUS_TYPE_LABELS,
  CLIENT_STATUS_LABELS,
  ORDER_STATUS_LABELS,
  STOCK_MOVEMENT_LABELS,
  label,
} from '../common/labels.js';
import { CreateExportDto } from './dto/create-export.dto.js';

type Filters = Record<string, string>;
type Row = Record<string, CellValue>;

interface ExportDataset {
  type: string;
  label: string;
  /** Every one of these must be held. Where §11 has a dedicated "Экспорт" permission it is
   * required *together with* "Просмотр": the rows come from the same scoped query the screen
   * uses, and that scope is only defined for someone who holds the view permission. */
  permissions: string[];
  /** Filters this dataset understands; anything else in the request is dropped. */
  filterKeys: string[];
  load(user: AuthenticatedUser, filters: Filters): Promise<{ columns: SheetColumn[]; rows: Row[] }>;
}

const CLIENT_SCOPE_FIELDS = { ownerField: 'assignedManagerId', regionField: 'regionId' } as const;
const AUDIT_EXPORT_LIMIT = 10_000;

const num = (value: Prisma.Decimal | null | undefined): number | null => (value ? value.toNumber() : null);
const col = (key: string, header: string, width?: number): SheetColumn => ({ key, header, width });

const SUMMARY_SELECT = {
  id: true,
  type: true,
  format: true,
  status: true,
  fileName: true,
  rowCount: true,
  error: true,
  createdAt: true,
  completedAt: true,
} as const;

/** §46/§82. Files are generated inside the request and kept on disk under STORAGE_DIR. The queued
 * flow §47 describes for heavy exports (BullMQ → notification → download) is not built — the
 * Export row and the separate download endpoint are shaped so it can slot in later. */
@Injectable()
export class ExportsService {
  private readonly logger = new Logger(ExportsService.name);
  private readonly storageDir = resolve(process.env.STORAGE_DIR ?? 'storage');
  private readonly datasets: ExportDataset[];

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly clients: ClientsService,
    private readonly orders: OrdersService,
    private readonly products: ProductsService,
    private readonly stock: StockService,
    private readonly finance: FinanceService,
    private readonly bonuses: BonusesService,
    private readonly approvals: ApprovalsService,
  ) {
    this.datasets = this.buildDatasets();
  }

  listTypes(user: AuthenticatedUser) {
    return this.datasets
      .filter((d) => d.permissions.every((p) => p in user.permissionScopes))
      .map((d) => ({ type: d.type, label: d.label, filterKeys: d.filterKeys }));
  }

  async create(user: AuthenticatedUser, dto: CreateExportDto) {
    const dataset = this.datasets.find((d) => d.type === dto.type);
    if (!dataset) throw new BadRequestException(`Неизвестный тип экспорта: ${dto.type}`);

    const missing = dataset.permissions.find((p) => !(p in user.permissionScopes));
    if (missing) throw new ForbiddenException(`Недостаточно прав: требуется "${missing}"`);

    const format: SpreadsheetFormat = dto.format ?? 'xlsx';
    const filters: Filters = {};
    for (const key of dataset.filterKeys) {
      const value = dto.filters?.[key];
      if (typeof value === 'string' && value !== '') filters[key] = value;
      if (typeof value === 'boolean') filters[key] = String(value);
    }

    const fileName = `${dataset.label} ${formatDate(new Date())}.${format}`;
    const record = await this.prisma.export.create({
      data: {
        organizationId: user.organizationId,
        type: dataset.type,
        format,
        filters,
        fileName,
        createdByUserId: user.id,
      },
    });

    try {
      const { columns, rows } = await dataset.load(user, filters);
      const buffer = await buildSpreadsheet(format, dataset.label, columns, rows);

      const relativePath = join('exports', `${record.id}.${format}`);
      await mkdir(join(this.storageDir, 'exports'), { recursive: true });
      await writeFile(join(this.storageDir, relativePath), buffer);

      const completed = await this.prisma.export.update({
        where: { id: record.id },
        data: { status: 'COMPLETED', filePath: relativePath, rowCount: rows.length, completedAt: new Date() },
        select: SUMMARY_SELECT,
      });

      // Data leaving the system is worth a trace: who took what, with which filters.
      await this.audit.record({
        organizationId: user.organizationId,
        userId: user.id,
        action: 'EXPORT',
        resource: 'Export',
        resourceId: record.id,
        after: { type: dataset.type, format, filters, rowCount: rows.length },
      });

      return completed;
    } catch (err) {
      this.logger.error(`Экспорт ${record.id} (${dataset.type}) не удался: ${String(err)}`);
      await this.prisma.export.update({
        where: { id: record.id },
        data: { status: 'FAILED', error: 'Не удалось сформировать файл', completedAt: new Date() },
      });
      throw err;
    }
  }

  /** An export is only ever visible to the person who made it — the file holds whatever *their*
   * rights allowed, which may be more than a colleague's. */
  findAll(user: AuthenticatedUser) {
    return this.prisma.export.findMany({
      where: { organizationId: user.organizationId, createdByUserId: user.id },
      select: SUMMARY_SELECT,
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
  }

  async findOne(user: AuthenticatedUser, id: string) {
    const found = await this.prisma.export.findFirst({
      where: { id, organizationId: user.organizationId, createdByUserId: user.id },
      select: SUMMARY_SELECT,
    });
    if (!found) throw new NotFoundException('Экспорт не найден');
    return found;
  }

  async download(user: AuthenticatedUser, id: string) {
    const found = await this.prisma.export.findFirst({
      where: { id, organizationId: user.organizationId, createdByUserId: user.id },
    });
    if (!found) throw new NotFoundException('Экспорт не найден');
    if (found.status !== 'COMPLETED' || !found.filePath) throw new NotFoundException('Файл экспорта не готов');

    try {
      const buffer = await readFile(join(this.storageDir, found.filePath));
      return { buffer, fileName: found.fileName, format: found.format as SpreadsheetFormat };
    } catch {
      throw new NotFoundException('Файл экспорта больше не хранится — сформируйте его заново');
    }
  }

  // -------------------------------------------------------------------------------------------

  private buildDatasets(): ExportDataset[] {
    return [
      {
        type: 'clients',
        label: 'Клиенты',
        permissions: ['clients.export', 'clients.view'],
        filterKeys: ['status', 'search', 'regionId', 'assignedManagerId'],
        load: async (user, filters) => {
          const clients = await this.clients.findAll(user, filters);
          return {
            columns: [
              col('name', 'Название', 32),
              col('region', 'Регион', 18),
              col('manager', 'Менеджер', 24),
              col('status', 'Статус', 20),
              col('contactPerson', 'Контактное лицо', 24),
              col('phone', 'Телефон', 18),
              col('telegram', 'Telegram', 18),
              col('legalEntities', 'Юрлиц', 10),
              col('comment', 'Комментарий', 30),
              col('createdAt', 'Создан', 18),
            ],
            rows: clients.map((c) => ({
              name: c.name,
              region: c.region.name,
              manager: c.assignedManager.fullName,
              status: label(CLIENT_STATUS_LABELS, c.status),
              contactPerson: c.contactPerson,
              phone: c.phone,
              telegram: c.telegram,
              legalEntities: c._count.legalEntities,
              comment: c.comment,
              createdAt: formatDateTime(c.createdAt),
            })),
          };
        },
      },
      {
        type: 'orders',
        label: 'Заказы',
        permissions: ['orders.export', 'orders.view'],
        filterKeys: ['status', 'clientId'],
        load: async (user, filters) => {
          const orders = await this.orders.findAll(user, filters);
          return {
            columns: [
              col('orderNumber', 'Номер', 14),
              col('createdAt', 'Дата', 18),
              col('client', 'Клиент', 30),
              col('legalEntity', 'Юрлицо', 30),
              col('manager', 'Менеджер', 24),
              col('warehouse', 'Склад', 20),
              col('region', 'Регион', 16),
              col('status', 'Статус', 20),
              col('amount', 'Сумма', 16),
              col('items', 'Позиции', 50),
            ],
            rows: orders.map((o) => ({
              orderNumber: o.orderNumber,
              createdAt: formatDateTime(o.createdAt),
              client: o.client.name,
              legalEntity: o.legalEntity.name,
              manager: o.assignedManager.fullName,
              warehouse: o.warehouse.name,
              region: o.region.name,
              status: label(ORDER_STATUS_LABELS, o.status),
              amount: o.items.reduce((sum, item) => sum.add(item.amount), new Prisma.Decimal(0)).toNumber(),
              items: o.items.map((item) => `${item.product.sku} × ${item.quantity.toString()} ${item.unit}`).join('; '),
            })),
          };
        },
      },
      {
        type: 'products',
        label: 'Товары',
        permissions: ['products.view'],
        filterKeys: ['status', 'search', 'category'],
        load: async (user, filters) => {
          const products = await this.products.findAll(user, filters);
          return {
            columns: [
              col('sku', 'Артикул', 16),
              col('name', 'Название', 36),
              col('unit', 'Единица', 12),
              col('category', 'Категория', 18),
              col('price', 'Цена', 14),
              col('minOrderQty', 'Мин. заказ', 12),
              col('minStock', 'Мин. остаток', 14),
              col('barcode', 'Штрихкод', 18),
              col('status', 'Статус', 14),
            ],
            rows: products.map((p) => ({
              sku: p.sku,
              name: p.name,
              unit: p.unit,
              category: p.category,
              price: num(p.prices[0]?.price),
              minOrderQty: num(p.minOrderQty),
              minStock: num(p.minStock),
              barcode: p.barcode,
              status: label(ACTIVE_ARCHIVED_LABELS, p.status),
            })),
          };
        },
      },
      {
        type: 'stocks',
        label: 'Остатки',
        permissions: ['warehouse.export', 'warehouse.view'],
        filterKeys: ['warehouseId', 'productId'],
        load: async (user, filters) => {
          const stocks = await this.stock.listStocks(user, filters);
          return {
            columns: [
              col('warehouse', 'Склад', 22),
              col('sku', 'Артикул', 16),
              col('product', 'Товар', 36),
              col('unit', 'Единица', 12),
              col('onHand', 'На складе', 14),
              col('reserved', 'В резерве', 14),
              col('available', 'Доступно', 14),
            ],
            rows: stocks.map((s) => ({
              warehouse: s.warehouse.name,
              sku: s.product.sku,
              product: s.product.name,
              unit: s.product.unit,
              onHand: s.quantityOnHand.toNumber(),
              reserved: s.quantityReserved.toNumber(),
              available: s.quantityAvailable.toNumber(),
            })),
          };
        },
      },
      {
        type: 'movements',
        label: 'Движения по складу',
        permissions: ['warehouse.export', 'warehouse.view'],
        filterKeys: ['warehouseId', 'productId'],
        load: async (user, filters) => {
          const movements = await this.stock.listMovements(user, filters);
          return {
            columns: [
              col('createdAt', 'Дата', 18),
              col('warehouse', 'Склад', 22),
              col('sku', 'Артикул', 16),
              col('product', 'Товар', 36),
              col('type', 'Тип', 20),
              col('quantity', 'Количество', 14),
              col('unit', 'Единица', 12),
              col('comment', 'Комментарий', 36),
            ],
            rows: movements.map((m) => ({
              createdAt: formatDateTime(m.createdAt),
              warehouse: m.warehouse.name,
              sku: m.product.sku,
              product: m.product.name,
              type: label(STOCK_MOVEMENT_LABELS, m.type),
              quantity: m.quantity.toNumber(),
              unit: m.product.unit,
              comment: m.comment,
            })),
          };
        },
      },
      {
        type: 'debts',
        label: 'Задолженность',
        permissions: ['finance.debt.view'],
        filterKeys: ['clientId', 'regionId', 'assignedManagerId', 'onlyOverdue'],
        load: async (user, filters) => {
          const debts = await this.finance.listDebts(user, { ...filters, onlyOverdue: filters.onlyOverdue === 'true' });
          return {
            columns: [
              col('client', 'Клиент', 30),
              col('legalEntity', 'Юрлицо', 30),
              col('inn', 'ИНН', 16),
              col('region', 'Регион', 16),
              col('totalDebt', 'Общий долг', 16),
              col('overdueDebt', 'Просрочено', 16),
              col('daysOverdue', 'Дней просрочки', 16),
            ],
            rows: debts.map((d) => ({
              client: d.legalEntity.client.name,
              legalEntity: d.legalEntity.name,
              inn: d.legalEntity.inn,
              region: d.legalEntity.client.region.name,
              totalDebt: d.totalDebt.toNumber(),
              overdueDebt: d.overdueDebt.toNumber(),
              daysOverdue: d.daysOverdue,
            })),
          };
        },
      },
      {
        type: 'payments',
        label: 'Оплаты',
        permissions: ['finance.debt.view'],
        filterKeys: ['legalEntityId', 'from', 'to'],
        load: async (user, filters) => {
          const period = filters.from || filters.to ? parsePeriod(filters.from, filters.to) : undefined;
          const payments = await this.finance.listPayments(user, {
            legalEntityId: filters.legalEntityId,
            from: period?.from,
            to: period?.to,
          });
          return {
            columns: [
              col('paymentDate', 'Дата', 18),
              col('client', 'Клиент', 30),
              col('legalEntity', 'Юрлицо', 30),
              col('amount', 'Сумма', 16),
              col('method', 'Способ', 18),
              col('comment', 'Комментарий', 36),
            ],
            rows: payments.map((p) => ({
              paymentDate: formatDateTime(p.paymentDate),
              client: p.legalEntity.client.name,
              legalEntity: p.legalEntity.name,
              amount: p.amount.toNumber(),
              method: p.method,
              comment: p.comment,
            })),
          };
        },
      },
      {
        type: 'credit_limits',
        label: 'Кредитные лимиты',
        permissions: ['finance.debt.view'],
        filterKeys: [],
        load: async (user) => {
          const limits = await this.prisma.creditLimit.findMany({
            where: {
              legalEntity: {
                client: {
                  organizationId: user.organizationId,
                  ...buildScopeWhere(user, 'finance.debt.view', CLIENT_SCOPE_FIELDS),
                },
              },
            },
            include: {
              legalEntity: { select: { name: true, inn: true, client: { select: { name: true } } } },
              createdBy: { select: { fullName: true } },
            },
            orderBy: [{ legalEntityId: 'asc' }, { startDate: 'desc' }],
          });
          return {
            columns: [
              col('client', 'Клиент', 30),
              col('legalEntity', 'Юрлицо', 30),
              col('inn', 'ИНН', 16),
              col('amount', 'Лимит', 16),
              col('startDate', 'Начало', 14),
              col('endDate', 'Окончание', 14),
              col('status', 'Статус', 12),
              col('createdBy', 'Кто установил', 24),
              col('comment', 'Комментарий', 30),
            ],
            rows: limits.map((l) => ({
              client: l.legalEntity.client.name,
              legalEntity: l.legalEntity.name,
              inn: l.legalEntity.inn,
              amount: l.amount.toNumber(),
              startDate: formatDate(l.startDate),
              endDate: formatDate(l.endDate),
              status: label(ACTIVE_ARCHIVED_LABELS, l.status),
              createdBy: l.createdBy.fullName,
              comment: l.comment,
            })),
          };
        },
      },
      {
        type: 'bonuses',
        label: 'Бонусы',
        permissions: ['bonuses.view'],
        filterKeys: [],
        load: async (user) => {
          const balances = await this.bonuses.listAllBalances(user);
          return {
            columns: [
              col('client', 'Клиент', 30),
              col('balance', 'Баланс', 14),
              col('unit', 'Единица', 12),
              col('lastType', 'Последняя операция', 22),
              col('lastQuantity', 'Количество', 14),
              col('lastAt', 'Дата операции', 18),
            ],
            rows: balances.map((b) => ({
              client: b.clientName,
              balance: b.balance.toNumber(),
              unit: b.unit,
              lastType: b.lastOperation ? label(BONUS_TYPE_LABELS, b.lastOperation.type) : null,
              lastQuantity: b.lastOperation ? b.lastOperation.quantity.toNumber() : null,
              lastAt: formatDateTime(b.lastOperation?.createdAt),
            })),
          };
        },
      },
      {
        type: 'approvals',
        label: 'Согласования',
        permissions: ['approvals.view'],
        filterKeys: ['status'],
        load: async (user, filters) => {
          const approvals = await this.approvals.findAll(user, { status: filters.status });
          return {
            columns: [
              col('createdAt', 'Дата', 18),
              col('type', 'Тип', 32),
              col('status', 'Статус', 18),
              col('requestedBy', 'Кто запросил', 24),
              col('reason', 'Причина', 50),
              col('approver', 'Кто решил', 24),
              col('decidedAt', 'Дата решения', 18),
              col('decisionComment', 'Комментарий', 36),
            ],
            rows: approvals.map((a) => ({
              createdAt: formatDateTime(a.createdAt),
              type: label(APPROVAL_TYPE_LABELS, a.type),
              status: label(APPROVAL_STATUS_LABELS, a.status),
              requestedBy: a.requestedBy.fullName,
              reason: a.reason,
              approver: a.approver?.fullName ?? null,
              decidedAt: formatDateTime(a.decidedAt),
              decisionComment: a.decisionComment,
            })),
          };
        },
      },
      {
        type: 'audit',
        label: 'История действий',
        permissions: ['system.audit'],
        filterKeys: ['resource', 'from', 'to'],
        load: async (user, filters) => {
          const period = filters.from || filters.to ? parsePeriod(filters.from, filters.to) : undefined;
          const entries = await this.prisma.auditLog.findMany({
            where: {
              organizationId: user.organizationId,
              ...(filters.resource ? { resource: filters.resource } : {}),
              ...(period ? { createdAt: { gte: period.from, lte: period.to } } : {}),
            },
            include: { user: { select: { fullName: true, login: true } } },
            orderBy: { createdAt: 'desc' },
            take: AUDIT_EXPORT_LIMIT,
          });
          return {
            columns: [
              col('createdAt', 'Дата', 18),
              col('user', 'Пользователь', 26),
              col('action', 'Действие', 18),
              col('resource', 'Объект', 22),
              col('resourceId', 'ID объекта', 38),
            ],
            rows: entries.map((e) => ({
              createdAt: formatDateTime(e.createdAt),
              user: e.user ? `${e.user.fullName} (${e.user.login})` : null,
              action: e.action,
              resource: e.resource,
              resourceId: e.resourceId,
            })),
          };
        },
      },
    ];
  }
}
