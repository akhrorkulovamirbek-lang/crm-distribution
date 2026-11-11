import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { dayKey, parsePeriod } from '../common/period.js';
import {
  CreateExpenseDto,
  CreateSupplierDto,
  PurchaseDto,
  SupplierAdjustmentDto,
  SupplierGoodsPaymentDto,
  SupplierPaymentDto,
  UpdateSupplierDto,
} from './dto/supplier.dto.js';

const clean = (value?: string) => value?.trim() || null;

/** «  ООО  Клинкер » → «ООО Клинкер»; an empty result is rejected. */
function normalizeName(value: string): string {
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name) throw new BadRequestException('Укажите название поставщика');
  return name;
}

const nameKey = (value: string) =>
  value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru');

/** Two simultaneous saves of the same name can both pass `assertNameFree`; the unique index then
 * stops the second one — answer it with the same 409, not a 500. */
const duplicateName =
  (name: string) =>
  (err: unknown): never => {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2002'
    ) {
      throw new ConflictException(`Поставщик «${name}» уже есть`);
    }
    throw err;
  };

/** Operation date: today or earlier (in the business time zone) — a typo like 2062 must not
 * silently move money into the future. */
function operationDate(value?: string): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (dayKey(date) > dayKey(new Date()))
    throw new BadRequestException('Дата операции не может быть в будущем');
  return date;
}

/** Raw-material suppliers and the plant's own spending. What we owe a supplier is never a stored
 * number: it is the sum of their ledger (purchases +, payments −), like a client's debt. */
@Injectable()
export class SuppliersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Every supplier with its balance: > 0 we owe them, < 0 we paid in advance (переплата). */
  async list(user: AuthenticatedUser) {
    const suppliers = await this.prisma.supplier.findMany({
      where: { organizationId: user.organizationId },
      orderBy: { name: 'asc' },
    });
    const sums = await this.prisma.supplierTransaction.groupBy({
      by: ['supplierId'],
      where: { organizationId: user.organizationId },
      _sum: { amount: true },
      _max: { date: true },
    });
    const bySupplier = new Map(sums.map((s) => [s.supplierId, s]));
    return suppliers.map((s) => ({
      ...s,
      balance: (
        bySupplier.get(s.id)?._sum.amount ?? new Prisma.Decimal(0)
      ).toNumber(),
      lastOperationAt: bySupplier.get(s.id)?._max.date ?? null,
    }));
  }

  async create(user: AuthenticatedUser, dto: CreateSupplierDto) {
    const name = normalizeName(dto.name);
    await this.assertNameFree(user, name);
    const supplier = await this.prisma.supplier
      .create({
        data: {
          organizationId: user.organizationId,
          name,
          inn: clean(dto.inn),
          phone: clean(dto.phone),
          supplies: clean(dto.supplies),
          comment: clean(dto.comment),
        },
      })
      .catch(duplicateName(name));
    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'CREATE',
      resource: 'Supplier',
      resourceId: supplier.id,
      after: supplier,
    });
    return supplier;
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateSupplierDto) {
    const before = await this.findOne(user, id);
    const name = dto.name !== undefined ? normalizeName(dto.name) : undefined;
    if (name !== undefined && name !== before.name)
      await this.assertNameFree(user, name, id);
    const supplier = await this.prisma.supplier
      .update({
        where: { id },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(dto.inn !== undefined ? { inn: clean(dto.inn) } : {}),
          ...(dto.phone !== undefined ? { phone: clean(dto.phone) } : {}),
          ...(dto.supplies !== undefined
            ? { supplies: clean(dto.supplies) }
            : {}),
          ...(dto.comment !== undefined ? { comment: clean(dto.comment) } : {}),
        },
      })
      .catch(duplicateName(name ?? before.name));
    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'UPDATE',
      resource: 'Supplier',
      resourceId: id,
      before,
      after: supplier,
    });
    return supplier;
  }

  async transactions(user: AuthenticatedUser, id: string) {
    await this.findOne(user, id);
    return this.prisma.supplierTransaction.findMany({
      where: { supplierId: id },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });
  }

  /** One raw material, every supplier that brought it: how much, for how much, the average price
   * and the last delivery — the answer to «у кого сколько клинкера взяли». */
  async byProduct(user: AuthenticatedUser, productId: string) {
    const rows = await this.prisma.supplierTransaction.groupBy({
      by: ['supplierId'],
      where: { organizationId: user.organizationId, productId, type: 'PURCHASE' },
      _sum: { quantity: true, amount: true },
      _count: true,
      _max: { date: true },
    });
    const suppliers = await this.prisma.supplier.findMany({
      where: { id: { in: rows.map((r) => r.supplierId) } },
      select: { id: true, name: true },
    });
    const nameOf = new Map(suppliers.map((s) => [s.id, s.name]));
    return rows
      .map((r) => {
        const quantity = r._sum.quantity ?? new Prisma.Decimal(0);
        const amount = r._sum.amount ?? new Prisma.Decimal(0);
        return {
          supplierId: r.supplierId,
          supplierName: nameOf.get(r.supplierId) ?? '—',
          deliveries: r._count,
          quantity: quantity.toNumber(),
          amount: amount.toNumber(),
          averagePrice: quantity.isZero() ? null : amount.div(quantity).toDecimalPlaces(2).toNumber(),
          lastDeliveryAt: r._max.date,
        };
      })
      .sort((a, b) => b.quantity - a.quantity);
  }

  async purchase(user: AuthenticatedUser, id: string, dto: PurchaseDto) {
    const supplier = await this.findOne(user, id);
    if (dto.productId || dto.warehouseId)
      return this.purchaseIntoStock(user, supplier, dto);
    return this.record(user, {
      supplierId: id,
      type: 'PURCHASE',
      amount: new Prisma.Decimal(dto.amount),
      date: operationDate(dto.date),
      material: clean(dto.material),
      quantity: dto.quantity ?? null,
      unit: clean(dto.unit),
      comment: clean(dto.comment),
    });
  }

  async pay(user: AuthenticatedUser, id: string, dto: SupplierPaymentDto) {
    await this.findOne(user, id);
    return this.record(user, {
      supplierId: id,
      type: 'PAYMENT',
      amount: new Prisma.Decimal(dto.amount).neg(),
      method: dto.method,
      date: operationDate(dto.date),
      comment: clean(dto.comment),
    });
  }

  /** Взаиморасчёт цементом: our finished product goes to the supplier instead of money. The
   * stock write-off and the payment row are one transaction — both or neither. */
  async payWithGoods(user: AuthenticatedUser, id: string, dto: SupplierGoodsPaymentDto) {
    const supplier = await this.findOne(user, id);
    const product = await this.prisma.product.findFirst({
      where: { id: dto.productId, organizationId: user.organizationId },
    });
    if (!product) throw new NotFoundException('Товар не найден');
    if (product.kind !== 'FINISHED')
      throw new BadRequestException(`«${product.name}» — сырьё, рассчитаться можно только готовым товаром`);
    const warehouse = await this.prisma.warehouse.findFirst({
      where: { id: dto.warehouseId, organizationId: user.organizationId },
    });
    if (!warehouse) throw new NotFoundException('Склад не найден');
    const date = operationDate(dto.date);
    const quantity = new Prisma.Decimal(dto.quantity);
    const amount = quantity.mul(dto.price).toDecimalPlaces(2);

    const { row, movement } = await this.prisma.$transaction(async (tx) => {
      const stock = await tx.stock.findUnique({
        where: { warehouseId_productId: { warehouseId: warehouse.id, productId: product.id } },
      });
      // what is reserved for confirmed orders is promised to clients — only the rest can go
      const available = stock ? stock.quantityOnHand.sub(stock.quantityReserved) : new Prisma.Decimal(0);
      if (available.lessThan(quantity)) {
        throw new BadRequestException(
          `На складе «${warehouse.name}» свободно только ${available.toString()} ${product.unit} «${product.name}»`,
        );
      }
      const row = await tx.supplierTransaction.create({
        data: {
          organizationId: user.organizationId,
          supplierId: supplier.id,
          type: 'PAYMENT',
          method: 'GOODS',
          amount: amount.neg(),
          date,
          productId: product.id,
          warehouseId: warehouse.id,
          material: product.name,
          quantity,
          unit: product.unit,
          comment: clean(dto.comment) ?? `Оплата товаром: ${quantity.toString()} ${product.unit} × ${dto.price}`,
          createdByUserId: user.id,
        },
      });
      await tx.stock.update({
        where: { id: stock!.id },
        data: { quantityOnHand: { decrement: quantity } },
      });
      const movement = await tx.stockMovement.create({
        data: {
          warehouseId: warehouse.id,
          productId: product.id,
          type: 'WRITE_OFF',
          quantity: quantity.neg(),
          comment: `Оплата поставщику «${supplier.name}»${dto.comment ? ` — ${dto.comment}` : ''}`,
          createdByUserId: user.id,
        },
      });
      return { row, movement };
    });
    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'CREATE',
      resource: 'SupplierTransaction',
      resourceId: row.id,
      after: row,
    });
    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'WRITE_OFF',
      resource: 'StockMovement',
      resourceId: movement.id,
      after: movement,
    });
    return row;
  }

  /** Fixing a mistake: never an edit of an old row, always a new signed ADJUSTMENT
   * (+ we owe more, − we owe less), with the reason written down. */
  async adjust(
    user: AuthenticatedUser,
    id: string,
    dto: SupplierAdjustmentDto,
  ) {
    await this.findOne(user, id);
    const comment = clean(dto.comment);
    if (!comment)
      throw new BadRequestException('Напишите причину корректировки');
    if (dto.amount === 0)
      throw new BadRequestException(
        'Сумма корректировки не может быть нулевой',
      );
    return this.record(user, {
      supplierId: id,
      type: 'ADJUSTMENT',
      amount: new Prisma.Decimal(dto.amount),
      date: operationDate(dto.date),
      comment,
    });
  }

  /** A purchase of сырьё that lands in a warehouse: the debt to the supplier and the stock
   * receipt are written in one transaction — both or neither. */
  private async purchaseIntoStock(
    user: AuthenticatedUser,
    supplier: { id: string; name: string },
    dto: PurchaseDto,
  ) {
    if (!dto.productId || !dto.warehouseId || !dto.quantity) {
      throw new BadRequestException(
        'Для поступления на склад укажите сырьё, склад и количество',
      );
    }
    const product = await this.prisma.product.findFirst({
      where: { id: dto.productId, organizationId: user.organizationId },
    });
    if (!product) throw new NotFoundException('Сырьё не найдено');
    const date = operationDate(dto.date);
    if (product.kind !== 'RAW')
      throw new BadRequestException(`«${product.name}» — не сырьё`);
    const warehouse = await this.prisma.warehouse.findFirst({
      where: { id: dto.warehouseId, organizationId: user.organizationId },
    });
    if (!warehouse) throw new NotFoundException('Склад не найден');

    const { row, movement } = await this.prisma.$transaction(async (tx) => {
      const row = await tx.supplierTransaction.create({
        data: {
          organizationId: user.organizationId,
          supplierId: supplier.id,
          type: 'PURCHASE',
          amount: dto.amount,
          date,
          productId: product.id,
          warehouseId: warehouse.id,
          material: product.name,
          quantity: dto.quantity,
          unit: product.unit,
          comment: clean(dto.comment),
          createdByUserId: user.id,
        },
      });
      await tx.stock.upsert({
        where: {
          warehouseId_productId: {
            warehouseId: warehouse.id,
            productId: product.id,
          },
        },
        create: {
          warehouseId: warehouse.id,
          productId: product.id,
          quantityOnHand: dto.quantity!,
        },
        update: { quantityOnHand: { increment: dto.quantity! } },
      });
      const movement = await tx.stockMovement.create({
        data: {
          warehouseId: warehouse.id,
          productId: product.id,
          type: 'RECEIPT',
          quantity: dto.quantity!,
          comment: `Приход от поставщика «${supplier.name}»${dto.comment ? ` — ${dto.comment}` : ''}`,
          createdByUserId: user.id,
        },
      });
      return { row, movement };
    });
    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'CREATE',
      resource: 'SupplierTransaction',
      resourceId: row.id,
      after: row,
    });
    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'RECEIPT',
      resource: 'StockMovement',
      resourceId: movement.id,
      after: movement,
    });
    return row;
  }

  listExpenses(user: AuthenticatedUser, from?: string, to?: string) {
    const period = parsePeriod(from, to);
    return this.prisma.expense.findMany({
      where: {
        organizationId: user.organizationId,
        date: { gte: period.from, lte: period.to },
      },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });
  }

  /** Categories used before — suggestions for the expense form. */
  async expenseCategories(user: AuthenticatedUser) {
    const rows = await this.prisma.expense.groupBy({
      by: ['category'],
      where: { organizationId: user.organizationId },
      _count: true,
    });
    return rows.sort((a, b) => b._count - a._count).map((r) => r.category);
  }

  async createExpense(user: AuthenticatedUser, dto: CreateExpenseDto) {
    const expense = await this.prisma.expense.create({
      data: {
        organizationId: user.organizationId,
        category: dto.category.trim(),
        amount: dto.amount,
        method: dto.method,
        date: operationDate(dto.date),
        comment: clean(dto.comment),
        createdByUserId: user.id,
      },
    });
    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'CREATE',
      resource: 'Expense',
      resourceId: expense.id,
      after: expense,
    });
    return expense;
  }

  private async record(
    user: AuthenticatedUser,
    data: Omit<
      Prisma.SupplierTransactionUncheckedCreateInput,
      'organizationId' | 'createdByUserId'
    >,
  ) {
    const row = await this.prisma.supplierTransaction.create({
      data: {
        ...data,
        organizationId: user.organizationId,
        createdByUserId: user.id,
      },
    });
    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'CREATE',
      resource: 'SupplierTransaction',
      resourceId: row.id,
      after: row,
    });
    return row;
  }

  /** Names are compared ignoring case and extra spaces: «ООО Клинкер» and «ооо  клинкер» are the
   * same supplier, and two cards for one company would split its balance in two. */
  private async assertNameFree(
    user: AuthenticatedUser,
    name: string,
    exceptId?: string,
  ) {
    const key = nameKey(name);
    // a plant has tens of suppliers, not thousands: comparing in code also catches inner spaces
    const others = await this.prisma.supplier.findMany({
      where: {
        organizationId: user.organizationId,
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { name: true },
    });
    const twin = others.find((s) => nameKey(s.name) === key);
    if (twin) throw new ConflictException(`Поставщик «${twin.name}» уже есть`);
  }

  private async findOne(user: AuthenticatedUser, id: string) {
    const supplier = await this.prisma.supplier.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!supplier) throw new NotFoundException('Поставщик не найден');
    return supplier;
  }
}
