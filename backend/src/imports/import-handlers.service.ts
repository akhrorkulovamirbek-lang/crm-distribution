import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { ClientsService } from '../clients/clients.service.js';
import { LegalEntitiesService } from '../legal-entities/legal-entities.service.js';
import { OutletsService } from '../outlets/outlets.service.js';
import { ProductsService } from '../products/products.service.js';
import { StockService } from '../stock/stock.service.js';
import { FinanceService } from '../finance/finance.service.js';
import { CreditLimitsService } from '../credit-limits/credit-limits.service.js';
import { BonusesService } from '../bonuses/bonuses.service.js';
import { buildScopeWhere } from '../permissions/permission-scope.helper.js';
import { parseDate, parseNumber } from '../common/spreadsheet.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import type { ImportType } from './import-definitions.js';

/** column key -> cell text ('' when the cell is empty or the optional column is absent) */
export type Cells = Record<string, string>;

/** What a validated row turns into: ids already resolved, numbers and dates already parsed.
 * It is stored as JSON between "preview" and "confirm", hence only JSON-safe values. */
export type RowPayload = Record<string, string | number | null>;

export type RowValidation = { ok: true; payload: RowPayload } | { ok: false; reason: string };
export type RowValidator = (cells: Cells) => RowValidation;

const CLIENT_SCOPE_FIELDS = { ownerField: 'assignedManagerId', regionField: 'regionId' } as const;

const fail = (reason: string): RowValidation => ({ ok: false, reason });
const ok = (payload: RowPayload): RowValidation => ({ ok: true, payload });
const norm = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();
const orNull = (text: string) => (text === '' ? null : text);
const orUndefined = <T>(value: T | null): T | undefined => value ?? undefined;

/** Case/space-insensitive index; several items may share one key (e.g. two clients, one name). */
class Lookup<T> {
  private readonly items = new Map<string, T[]>();

  constructor(entries: T[], keyOf: (item: T) => string) {
    for (const item of entries) {
      const key = norm(keyOf(item));
      this.items.set(key, [...(this.items.get(key) ?? []), item]);
    }
  }

  get(key: string): T[] {
    return this.items.get(norm(key)) ?? [];
  }
}

interface LegalEntityRef {
  id: string;
  inn: string;
  clientId: string;
  client: { name: string };
}

function resolveLegalEntity(
  byInn: Lookup<LegalEntityRef>,
  inn: string,
  clientName: string,
): { item: LegalEntityRef } | { reason: string } {
  const matches = clientName ? byInn.get(inn).filter((le) => norm(le.client.name) === norm(clientName)) : byInn.get(inn);
  if (matches.length === 0) {
    return { reason: clientName ? `Юрлицо с ИНН ${inn} у клиента «${clientName}» не найдено` : `Юрлицо с ИНН ${inn} не найдено` };
  }
  if (matches.length > 1) return { reason: `ИНН ${inn} заведён у нескольких клиентов — заполните колонку «Клиент»` };
  return { item: matches[0] };
}

function resolveByName<T>(byName: Lookup<T>, name: string, what: string): { item: T } | { reason: string } {
  const matches = byName.get(name);
  if (matches.length === 0) return { reason: `${what} «${name}» не найден в CRM` };
  if (matches.length > 1) return { reason: `В CRM несколько записей «${name}» (${what.toLowerCase()}) — переименуйте одну из них` };
  return { item: matches[0] };
}

function positiveNumber(text: string, header: string): { value: number } | { reason: string } {
  const value = parseNumber(text);
  if (value === null) return { reason: `${header}: «${text}» — не число` };
  if (value <= 0) return { reason: `${header}: должно быть больше нуля` };
  return { value };
}

/** '' -> null (not given); otherwise a real date or an error. */
function optionalDate(text: string, header: string): { value: Date | null } | { reason: string } {
  if (text === '') return { value: null };
  const value = parseDate(text);
  if (!value) return { reason: `${header}: «${text}» — не дата (нужно ДД.ММ.ГГГГ)` };
  return { value };
}

/** Per-type logic behind §44's "Проверка данных" (createValidator) and "Запись в CRM" (apply).
 *
 * Writing goes through the same services the screens use, so an imported row gets exactly the
 * rules and the Audit Log entry a hand-entered one would. */
@Injectable()
export class ImportHandlersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clients: ClientsService,
    private readonly legalEntities: LegalEntitiesService,
    private readonly outlets: OutletsService,
    private readonly products: ProductsService,
    private readonly stock: StockService,
    private readonly finance: FinanceService,
    private readonly creditLimits: CreditLimitsService,
    private readonly bonuses: BonusesService,
  ) {}

  /** Loads the reference data once per file and returns a checker to run on every row. The
   * checker also remembers what it has already accepted, so duplicates inside one file are caught. */
  createValidator(type: ImportType, user: AuthenticatedUser): Promise<RowValidator> {
    switch (type) {
      case 'clients':
        return this.clientsValidator(user);
      case 'legal_entities':
        return this.legalEntitiesValidator(user);
      case 'outlets':
        return this.outletsValidator(user);
      case 'products':
        return this.productsValidator(user);
      case 'stocks':
        return this.stocksValidator(user);
      case 'initial_debt':
        return this.initialDebtValidator(user);
      case 'credit_limits':
        return this.creditLimitsValidator(user);
      case 'bonuses':
        return this.bonusesValidator(user);
      case 'production_use':
        return this.productionUseValidator(user);
    }
  }

  async apply(type: ImportType, user: AuthenticatedUser, p: RowPayload): Promise<void> {
    const text = (key: string) => orUndefined(p[key] as string | null);
    const num = (key: string) => orUndefined(p[key] as number | null);

    switch (type) {
      case 'clients':
        await this.clients.create(user, {
          name: p.name as string,
          regionId: p.regionId as string,
          assignedManagerId: p.assignedManagerId as string,
          contactPerson: text('contactPerson'),
          phone: text('phone'),
          telegram: text('telegram'),
          comment: text('comment'),
          dealerId: text('dealerId'),
        });
        return;
      case 'legal_entities':
        await this.legalEntities.create(
          user,
          p.clientId as string,
          {
            name: p.name as string,
            inn: p.inn as string,
            legalAddress: text('legalAddress'),
            bankAccount: text('bankAccount'),
            bank: text('bank'),
            mfo: text('mfo'),
            contractNumber: text('contractNumber'),
            contractDate: text('contractDate'),
          },
          'clients.create',
        );
        return;
      case 'outlets':
        await this.outlets.create(
          user,
          {
            clientId: p.clientId as string,
            name: p.name as string,
            legalEntityId: text('legalEntityId'),
            regionId: p.regionId as string,
            assignedManagerId: p.assignedManagerId as string,
            address: text('address'),
            contactPerson: text('contactPerson'),
            phone: text('phone'),
            deliveryAddress: text('deliveryAddress'),
            comment: text('comment'),
          },
          'clients.create',
        );
        return;
      case 'products':
        await this.products.create(user, {
          sku: p.sku as string,
          name: p.name as string,
          unit: p.unit as string,
          category: text('category'),
          price: num('price'),
          barcode: text('barcode'),
          minOrderQty: num('minOrderQty'),
          minStock: num('minStock'),
          description: text('description'),
        });
        return;
      case 'stocks':
        await this.stock.adjust(user, {
          warehouseId: p.warehouseId as string,
          productId: p.productId as string,
          type: 'INITIAL',
          quantity: p.quantity as number,
          comment: text('comment') ?? 'Импорт начальных остатков',
        });
        return;
      case 'initial_debt':
        await this.finance.recordInitialDebt(user, {
          legalEntityId: p.legalEntityId as string,
          amount: p.amount as number,
          date: p.date ? new Date(p.date as string) : undefined,
          comment: text('comment') ?? 'Импорт начальной задолженности',
        });
        return;
      case 'credit_limits':
        await this.creditLimits.create(user, p.legalEntityId as string, {
          amount: p.amount as number,
          startDate: text('startDate'),
          endDate: text('endDate'),
          comment: text('comment'),
        });
        return;
      case 'production_use':
        await this.stock.adjust(user, {
          warehouseId: p.warehouseId as string,
          productId: p.productId as string,
          type: 'PRODUCTION_USE',
          quantity: -(p.quantity as number),
          comment: p.comment as string,
        }, p.date ? new Date(p.date as string) : undefined);
        return;
      case 'bonuses':
        await this.bonuses.create(user, {
          clientId: p.clientId as string,
          legalEntityId: text('legalEntityId'),
          unit: p.unit as string,
          type: 'ACCRUAL',
          quantity: p.quantity as number,
          reason: p.reason as string,
          comment: text('comment'),
        });
        return;
    }
  }

  // -------------------------------------------------------------------------------------------

  private async clientsValidator(user: AuthenticatedUser): Promise<RowValidator> {
    const organizationId = user.organizationId;
    const [regions, users, existing] = await Promise.all([
      this.prisma.region.findMany({ where: { organizationId }, select: { id: true, name: true } }),
      this.prisma.user.findMany({ where: { organizationId, status: 'ACTIVE' }, select: { id: true, login: true } }),
      this.prisma.client.findMany({ where: { organizationId }, select: { id: true, name: true, clientType: true, dealerId: true } }),
    ]);
    const regionByName = new Lookup(regions, (r) => r.name);
    const userByLogin = new Lookup(users, (u) => u.login);
    const dealerByName = new Lookup(existing.filter((c) => c.clientType === 'DEALER' && !c.dealerId), (c) => c.name);
    const inCrm = new Set(existing.map((c) => norm(c.name)));
    const inFile = new Set<string>();
    // §10 for a new client (ClientsService.create enforces the same rule; checking here too puts
    // the refusal in the preview instead of at write time).
    const scope = user.permissionScopes['clients.create'];

    return (cells) => {
      const key = norm(cells.name);
      if (inCrm.has(key)) return fail(`Клиент «${cells.name}» уже есть в CRM`);
      if (inFile.has(key)) return fail(`Клиент «${cells.name}» повторяется в файле`);

      const region = regionByName.get(cells.region)[0];
      if (!region) return fail(`Регион «${cells.region}» не найден в справочнике`);

      let managerId = user.id;
      if (cells.manager) {
        const manager = userByLogin.get(cells.manager)[0];
        if (!manager) return fail(`Пользователь с логином «${cells.manager}» не найден`);
        managerId = manager.id;
      }
      if (scope === 'OWN' && managerId !== user.id) return fail('Ваши права позволяют заводить клиентов только на себя');
      if (scope === 'REGION' && region.id !== user.regionId) return fail('Ваши права позволяют заводить клиентов только в своём регионе');

      let dealerId: string | null = null;
      if (cells.dealer) {
        const dealer = resolveByName(dealerByName, cells.dealer, 'Дилер');
        if ('reason' in dealer) return fail(dealer.reason);
        dealerId = dealer.item.id;
      }

      inFile.add(key);
      return ok({
        dealerId,
        name: cells.name,
        regionId: region.id,
        assignedManagerId: managerId,
        contactPerson: orNull(cells.contactPerson),
        phone: orNull(cells.phone),
        telegram: orNull(cells.telegram),
        comment: orNull(cells.comment),
      });
    };
  }

  private scopedClients(user: AuthenticatedUser, permissionCode: string) {
    return this.prisma.client.findMany({
      where: { organizationId: user.organizationId, ...buildScopeWhere(user, permissionCode, CLIENT_SCOPE_FIELDS) },
      select: {
        id: true,
        name: true,
        regionId: true,
        assignedManagerId: true,
        legalEntities: { select: { id: true, name: true, inn: true } },
        outlets: { select: { name: true } },
      },
    });
  }

  private async legalEntitiesValidator(user: AuthenticatedUser): Promise<RowValidator> {
    const clients = await this.scopedClients(user, 'clients.create');
    const clientByName = new Lookup(clients, (c) => c.name);
    const inCrm = new Set(clients.flatMap((c) => c.legalEntities.map((le) => `${c.id}|${le.inn}`)));
    const inFile = new Set<string>();

    return (cells) => {
      const client = resolveByName(clientByName, cells.client, 'Клиент');
      if ('reason' in client) return fail(client.reason);

      const inn = cells.inn.replace(/\s/g, '');
      if (!/^\d{9,14}$/.test(inn)) return fail(`ИНН «${cells.inn}»: нужны только цифры, от 9 до 14 знаков`);

      const key = `${client.item.id}|${inn}`;
      if (inCrm.has(key)) return fail(`У клиента «${cells.client}» уже есть юрлицо с ИНН ${inn}`);
      if (inFile.has(key)) return fail(`Юрлицо с ИНН ${inn} для клиента «${cells.client}» повторяется в файле`);

      const contractDate = optionalDate(cells.contractDate, 'Дата договора');
      if ('reason' in contractDate) return fail(contractDate.reason);

      inFile.add(key);
      return ok({
        clientId: client.item.id,
        name: cells.name,
        inn,
        legalAddress: orNull(cells.legalAddress),
        bankAccount: orNull(cells.bankAccount),
        bank: orNull(cells.bank),
        mfo: orNull(cells.mfo),
        contractNumber: orNull(cells.contractNumber),
        contractDate: contractDate.value?.toISOString() ?? null,
      });
    };
  }

  private async outletsValidator(user: AuthenticatedUser): Promise<RowValidator> {
    const organizationId = user.organizationId;
    const [clients, regions, users] = await Promise.all([
      this.scopedClients(user, 'clients.create'),
      this.prisma.region.findMany({ where: { organizationId }, select: { id: true, name: true } }),
      this.prisma.user.findMany({ where: { organizationId, status: 'ACTIVE' }, select: { id: true, login: true } }),
    ]);
    const clientByName = new Lookup(clients, (c) => c.name);
    const regionByName = new Lookup(regions, (r) => r.name);
    const userByLogin = new Lookup(users, (u) => u.login);
    const inCrm = new Set(clients.flatMap((c) => c.outlets.map((o) => `${c.id}|${norm(o.name)}`)));
    const inFile = new Set<string>();

    return (cells) => {
      const client = resolveByName(clientByName, cells.client, 'Клиент');
      if ('reason' in client) return fail(client.reason);

      const key = `${client.item.id}|${norm(cells.name)}`;
      if (inCrm.has(key)) return fail(`У клиента «${cells.client}» уже есть точка «${cells.name}»`);
      if (inFile.has(key)) return fail(`Точка «${cells.name}» клиента «${cells.client}» повторяется в файле`);

      let legalEntityId: string | null = null;
      if (cells.legalEntity) {
        const legalEntity = client.item.legalEntities.find((le) => norm(le.name) === norm(cells.legalEntity));
        if (!legalEntity) return fail(`У клиента «${cells.client}» нет юрлица «${cells.legalEntity}»`);
        legalEntityId = legalEntity.id;
      }

      let regionId = client.item.regionId;
      if (cells.region) {
        const region = regionByName.get(cells.region)[0];
        if (!region) return fail(`Регион «${cells.region}» не найден в справочнике`);
        regionId = region.id;
      }

      let managerId = client.item.assignedManagerId;
      if (cells.manager) {
        const manager = userByLogin.get(cells.manager)[0];
        if (!manager) return fail(`Пользователь с логином «${cells.manager}» не найден`);
        managerId = manager.id;
      }

      inFile.add(key);
      return ok({
        clientId: client.item.id,
        name: cells.name,
        legalEntityId,
        regionId,
        assignedManagerId: managerId,
        address: orNull(cells.address),
        contactPerson: orNull(cells.contactPerson),
        phone: orNull(cells.phone),
        deliveryAddress: orNull(cells.deliveryAddress),
        comment: orNull(cells.comment),
      });
    };
  }

  private async productsValidator(user: AuthenticatedUser): Promise<RowValidator> {
    const existing = await this.prisma.product.findMany({
      where: { organizationId: user.organizationId },
      select: { sku: true },
    });
    const inCrm = new Set(existing.map((p) => norm(p.sku)));
    const canSetPrice = 'products.price.edit' in user.permissionScopes;
    const inFile = new Set<string>();

    return (cells) => {
      const key = norm(cells.sku);
      if (inCrm.has(key)) return fail(`Товар с артикулом «${cells.sku}» уже есть в CRM`);
      if (inFile.has(key)) return fail(`Артикул «${cells.sku}» повторяется в файле`);

      let price: number | null = null;
      if (cells.price) {
        if (!canSetPrice) return fail('Цену может задать только руководство (право «Изменение цен») — оставьте колонку пустой');
        const parsed = positiveNumber(cells.price, 'Цена');
        if ('reason' in parsed) return fail(parsed.reason);
        price = parsed.value;
      }

      let minOrderQty: number | null = null;
      if (cells.minOrderQty) {
        const parsed = positiveNumber(cells.minOrderQty, 'Минимальный заказ');
        if ('reason' in parsed) return fail(parsed.reason);
        minOrderQty = parsed.value;
      }

      let minStock: number | null = null;
      if (cells.minStock) {
        minStock = parseNumber(cells.minStock);
        if (minStock === null) return fail(`Минимальный остаток: «${cells.minStock}» — не число`);
        if (minStock < 0) return fail('Минимальный остаток: не может быть меньше нуля');
      }

      inFile.add(key);
      return ok({
        sku: cells.sku,
        name: cells.name,
        unit: cells.unit,
        category: orNull(cells.category),
        price,
        barcode: orNull(cells.barcode),
        minOrderQty,
        minStock,
        description: orNull(cells.description),
      });
    };
  }

  private async stocksValidator(user: AuthenticatedUser): Promise<RowValidator> {
    const organizationId = user.organizationId;
    const [warehouses, products, stocks] = await Promise.all([
      this.prisma.warehouse.findMany({ where: { organizationId, status: 'ACTIVE' }, select: { id: true, name: true } }),
      this.prisma.product.findMany({ where: { organizationId }, select: { id: true, sku: true } }),
      this.prisma.stock.findMany({ where: { warehouse: { organizationId } }, select: { warehouseId: true, productId: true } }),
    ]);
    const warehouseByName = new Lookup(warehouses, (w) => w.name);
    const productBySku = new Lookup(products, (p) => p.sku);
    const inCrm = new Set(stocks.map((s) => `${s.warehouseId}|${s.productId}`));
    const inFile = new Set<string>();

    return (cells) => {
      const warehouse = resolveByName(warehouseByName, cells.warehouse, 'Склад');
      if ('reason' in warehouse) return fail(warehouse.reason);

      const product = productBySku.get(cells.sku)[0];
      if (!product) return fail(`Товар с артикулом «${cells.sku}» не найден в CRM`);

      const quantity = positiveNumber(cells.quantity, 'Количество');
      if ('reason' in quantity) return fail(quantity.reason);

      // "Начальный" means the first one: a second load would add to the stock, not replace it.
      const key = `${warehouse.item.id}|${product.id}`;
      if (inCrm.has(key)) {
        return fail(`Остаток «${cells.sku}» на складе «${cells.warehouse}» уже заведён — изменить его можно корректировкой`);
      }
      if (inFile.has(key)) return fail(`«${cells.sku}» на складе «${cells.warehouse}» повторяется в файле`);

      inFile.add(key);
      return ok({
        warehouseId: warehouse.item.id,
        productId: product.id,
        quantity: quantity.value,
        comment: orNull(cells.comment),
      });
    };
  }

  /** End-of-shift report: what raw material production used. Each row comes off the stock; the
   * running total per warehouse and material is checked across the whole file, so ten rows of
   * клинкер cannot together take more than there is. */
  private async productionUseValidator(user: AuthenticatedUser): Promise<RowValidator> {
    const organizationId = user.organizationId;
    const [warehouses, products, stocks] = await Promise.all([
      this.prisma.warehouse.findMany({ where: { organizationId, status: 'ACTIVE' }, select: { id: true, name: true } }),
      this.prisma.product.findMany({ where: { organizationId, kind: 'RAW' }, select: { id: true, sku: true, name: true, unit: true } }),
      this.prisma.stock.findMany({ where: { warehouse: { organizationId } }, select: { warehouseId: true, productId: true, quantityOnHand: true } }),
    ]);
    const warehouseByName = new Lookup(warehouses, (w) => w.name);
    const rawBySku = new Lookup(products, (p) => p.sku);
    const rawByName = new Lookup(products, (p) => p.name);
    const left = new Map(stocks.map((s) => [`${s.warehouseId}|${s.productId}`, s.quantityOnHand.toNumber()]));
    const today = new Date();

    return (cells) => {
      let warehouse: { id: string; name: string };
      if (cells.warehouse) {
        const found = resolveByName(warehouseByName, cells.warehouse, 'Склад');
        if ('reason' in found) return fail(found.reason);
        warehouse = found.item;
      } else if (warehouses.length === 1) {
        warehouse = warehouses[0];
      } else {
        return fail('Складов несколько — заполните колонку «Склад»');
      }

      const product = rawBySku.get(cells.material)[0] ?? (rawByName.get(cells.material).length === 1 ? rawByName.get(cells.material)[0] : undefined);
      if (!product) {
        return fail(
          rawByName.get(cells.material).length > 1
            ? `Сырьё «${cells.material}» заведено несколько раз — укажите артикул`
            : `Сырьё «${cells.material}» не найдено в CRM (нужно название или артикул сырья)`,
        );
      }

      const quantity = positiveNumber(cells.quantity, 'Количество');
      if ('reason' in quantity) return fail(quantity.reason);

      const date = optionalDate(cells.date, 'Дата');
      if ('reason' in date) return fail(date.reason);
      if (date.value && date.value > today) return fail('Дата смены не может быть в будущем');

      const key = `${warehouse.id}|${product.id}`;
      const remaining = left.get(key) ?? 0;
      if (quantity.value > remaining + 1e-9) {
        return fail(
          `«${product.name}» на складе «${warehouse.name}»: осталось ${Math.round(remaining * 1000) / 1000} ${product.unit}, а списать нужно ${quantity.value}`,
        );
      }
      left.set(key, remaining - quantity.value);

      const day = (date.value ?? today).toLocaleDateString('ru-RU', { timeZone: 'Asia/Tashkent' });
      const comment = [`Расход на производство ${day}`, cells.shift && `смена ${cells.shift}`, cells.comment].filter(Boolean).join(', ');
      return ok({ warehouseId: warehouse.id, productId: product.id, quantity: quantity.value, comment, date: date.value?.toISOString() ?? null });
    };
  }

  private scopedLegalEntities(user: AuthenticatedUser, permissionCode: string): Promise<LegalEntityRef[]> {
    return this.prisma.legalEntity.findMany({
      where: {
        client: { organizationId: user.organizationId, ...buildScopeWhere(user, permissionCode, CLIENT_SCOPE_FIELDS) },
      },
      select: { id: true, inn: true, clientId: true, client: { select: { name: true } } },
    });
  }

  private async initialDebtValidator(user: AuthenticatedUser): Promise<RowValidator> {
    const [legalEntities, loaded] = await Promise.all([
      this.scopedLegalEntities(user, 'finance.debt.adjust'),
      this.prisma.financialTransaction.findMany({
        where: { organizationId: user.organizationId, type: 'INITIAL_DEBT' },
        select: { legalEntityId: true },
      }),
    ]);
    const byInn = new Lookup(legalEntities, (le) => le.inn);
    const inCrm = new Set(loaded.map((t) => t.legalEntityId));
    const inFile = new Set<string>();
    const now = new Date();

    return (cells) => {
      const legalEntity = resolveLegalEntity(byInn, cells.inn, cells.client);
      if ('reason' in legalEntity) return fail(legalEntity.reason);

      const amount = positiveNumber(cells.amount, 'Сумма');
      if ('reason' in amount) return fail(amount.reason);

      const date = optionalDate(cells.date, 'Дата возникновения');
      if ('reason' in date) return fail(date.reason);
      if (date.value && date.value > now) return fail('Дата возникновения не может быть в будущем');

      if (inCrm.has(legalEntity.item.id)) {
        return fail(`Начальная задолженность по ИНН ${cells.inn} уже загружена — изменить её можно корректировкой`);
      }
      if (inFile.has(legalEntity.item.id)) return fail(`ИНН ${cells.inn} повторяется в файле`);

      inFile.add(legalEntity.item.id);
      return ok({
        legalEntityId: legalEntity.item.id,
        amount: amount.value,
        date: date.value?.toISOString() ?? null,
        comment: orNull(cells.comment),
      });
    };
  }

  private async creditLimitsValidator(user: AuthenticatedUser): Promise<RowValidator> {
    const byInn = new Lookup(await this.scopedLegalEntities(user, 'finance.credit_limit.edit'), (le) => le.inn);
    const inFile = new Set<string>();

    return (cells) => {
      const legalEntity = resolveLegalEntity(byInn, cells.inn, cells.client);
      if ('reason' in legalEntity) return fail(legalEntity.reason);

      const amount = positiveNumber(cells.amount, 'Лимит');
      if ('reason' in amount) return fail(amount.reason);

      const startDate = optionalDate(cells.startDate, 'Дата начала');
      if ('reason' in startDate) return fail(startDate.reason);
      const endDate = optionalDate(cells.endDate, 'Дата окончания');
      if ('reason' in endDate) return fail(endDate.reason);
      if (startDate.value && endDate.value && endDate.value < startDate.value) {
        return fail('Дата окончания раньше даты начала');
      }

      if (inFile.has(legalEntity.item.id)) return fail(`ИНН ${cells.inn} повторяется в файле`);

      inFile.add(legalEntity.item.id);
      return ok({
        legalEntityId: legalEntity.item.id,
        amount: amount.value,
        startDate: startDate.value?.toISOString() ?? null,
        endDate: endDate.value?.toISOString() ?? null,
        comment: orNull(cells.comment),
      });
    };
  }

  private async bonusesValidator(user: AuthenticatedUser): Promise<RowValidator> {
    const clientByName = new Lookup(await this.scopedClients(user, 'bonuses.accrue'), (c) => c.name);

    return (cells) => {
      const client = resolveByName(clientByName, cells.client, 'Клиент');
      if ('reason' in client) return fail(client.reason);

      const quantity = positiveNumber(cells.quantity, 'Количество');
      if ('reason' in quantity) return fail(quantity.reason);

      let legalEntityId: string | null = null;
      if (cells.inn) {
        const legalEntity = client.item.legalEntities.find((le) => le.inn === cells.inn.replace(/\s/g, ''));
        if (!legalEntity) return fail(`У клиента «${cells.client}» нет юрлица с ИНН ${cells.inn}`);
        legalEntityId = legalEntity.id;
      }

      return ok({
        clientId: client.item.id,
        legalEntityId,
        unit: cells.unit,
        quantity: quantity.value,
        reason: cells.reason || 'Импорт бонусов',
        comment: orNull(cells.comment),
      });
    };
  }
}
