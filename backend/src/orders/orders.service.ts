import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { StockService } from '../stock/stock.service.js';
import { ClientsService } from '../clients/clients.service.js';
import { ClientTermsService } from '../clients/client-terms.service.js';
import { CreditLimitsService } from '../credit-limits/credit-limits.service.js';
import { FinanceService } from '../finance/finance.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { assertCreatableInScope, buildActionScopeWhere, buildScopeWhere } from '../permissions/permission-scope.helper.js';
import { ORDER_STATUS_LABELS, label } from '../common/labels.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { Prisma } from '../generated/prisma/client.js';
import { UpdateOrderDetailsDto } from './dto/update-order-details.dto.js';
import { CreateOrderDto } from './dto/create-order.dto.js';
import { UpdateOrderDto } from './dto/update-order.dto.js';
import { RequestEditDto } from './dto/request-edit.dto.js';
import { CancelOrderDto } from './dto/cancel-order.dto.js';
import { CreditPreviewDto } from './dto/credit-preview.dto.js';

const SCOPE_FIELDS = { ownerField: 'assignedManagerId', regionField: 'regionId' } as const;

const WITH_RELATIONS = {
  client: { select: { id: true, name: true } },
  legalEntity: { select: { id: true, name: true, inn: true } },
  assignedManager: { select: { id: true, fullName: true, login: true } },
  warehouse: { select: { id: true, name: true } },
  outlet: { select: { id: true, name: true } },
  region: { select: { id: true, name: true } },
  items: { include: { product: { select: { id: true, sku: true, name: true } } } },
} as const;

export interface OrderFilters {
  status?: string;
  clientId?: string;
}

/** §41 "приближение к кредитному лимиту": judgment call — the spec names the event but not the
 * threshold. Warn once committed exposure reaches this share of the limit. */
export const CREDIT_LIMIT_WARNING_RATIO = 0.8;

type OrderWithRelations = Prisma.OrderGetPayload<{ include: typeof WITH_RELATIONS }>;

export interface EditPayload {
  comment?: string;
  desiredShipmentDate?: string;
  /** New quantities of order lines (in the line's unit). */
  items?: { orderItemId: string; quantity: number }[];
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly stock: StockService,
    private readonly clientsService: ClientsService,
    private readonly clientTerms: ClientTermsService,
    private readonly creditLimits: CreditLimitsService,
    private readonly finance: FinanceService,
    private readonly notifications: NotificationsService,
  ) {}

  findAll(user: AuthenticatedUser, filters: OrderFilters) {
    const scopeWhere = buildScopeWhere(user, 'orders.view', SCOPE_FIELDS);
    return this.prisma.order.findMany({
      where: {
        organizationId: user.organizationId,
        ...scopeWhere,
        ...(filters.status ? { status: filters.status as never } : {}),
        ...(filters.clientId ? { clientId: filters.clientId } : {}),
      },
      include: WITH_RELATIONS,
      orderBy: { createdAt: 'desc' },
    });
  }

  /** `actionPermission`: when the caller is about to change the order (edit, confirm, cancel,
   * ship), the order must also be inside that permission's own §10 scope. */
  async findOne(user: AuthenticatedUser, id: string, actionPermission?: string) {
    const scopeWhere = buildActionScopeWhere(user, 'orders.view', actionPermission, SCOPE_FIELDS);
    const order = await this.prisma.order.findFirst({
      where: { id, organizationId: user.organizationId, ...scopeWhere },
      include: WITH_RELATIONS,
    });
    if (!order) throw new NotFoundException('Заказ не найден');
    return order;
  }

  /** §10-scope-unchecked variant (still tenant-checked) for internal use: ApprovalsService, which
   * knows the organization from the Approval row, and the weighbridge, whose operator ships any
   * order of the organization. Never expose it to a route guarded only by an orders.* permission. */
  async findOneUnscoped(organizationId: string, id: string) {
    const order = await this.prisma.order.findFirst({ where: { id, organizationId }, include: WITH_RELATIONS });
    if (!order) throw new NotFoundException('Заказ не найден');
    return order;
  }

  async create(user: AuthenticatedUser, dto: CreateOrderDto) {
    // §24 checks: client access (incl. §10 scope), legal entity ownership, warehouse/product
    // validity, price, available stock, bonuses. Debt and credit limit are checked together at
    // confirm time (§35), not here — a draft commits nothing.
    const client = await this.clientsService.findOne(user, dto.clientId); // throws if inaccessible

    // An order's §10 owner is its assigned manager and its region is the client's.
    assertCreatableInScope(
      user,
      'orders.create',
      { ownerId: dto.assignedManagerId ?? user.id, regionId: client.regionId },
      'создавать заказы',
    );

    if (dto.useBonus) {
      // §24 #10. `useBonus` is only a marker (the bonus itself is spent by a manual "использование"
      // operation — §40 keeps automatic rules out of the MVP), so all there is to check is that the
      // client has something to spend.
      const balances = await this.prisma.bonusTransaction.groupBy({
        by: ['unit'],
        where: { clientId: dto.clientId },
        _sum: { quantity: true },
      });
      if (!balances.some((b) => b._sum.quantity?.greaterThan(0))) {
        throw new BadRequestException('У клиента нет бонусов для использования');
      }
    }

    const legalEntity = await this.prisma.legalEntity.findFirst({
      where: { id: dto.legalEntityId, clientId: dto.clientId },
    });
    if (!legalEntity) throw new BadRequestException('Юридическое лицо не принадлежит клиенту');

    const warehouse = await this.prisma.warehouse.findFirst({
      where: { id: dto.warehouseId, organizationId: user.organizationId },
    });
    if (!warehouse) throw new BadRequestException('Склад не найден');

    if (dto.outletId) {
      const outlet = await this.prisma.outlet.findFirst({ where: { id: dto.outletId, clientId: dto.clientId } });
      if (!outlet) throw new BadRequestException('Точка не принадлежит клиенту');
    }

    const itemsData: { productId: string; quantity: Prisma.Decimal; unit: string; price: Prisma.Decimal; listPrice: Prisma.Decimal; amount: Prisma.Decimal }[] = [];
    // the client's own prices (dealers each get theirs) are the default; a hand-typed price wins
    const clientPrices = await this.clientTerms.currentPrices(dto.clientId);
    for (const item of dto.items) {
      const product = await this.prisma.product.findFirst({
        where: { id: item.productId, organizationId: user.organizationId, status: 'ACTIVE' },
        include: { prices: { orderBy: { effectiveFrom: 'desc' }, take: 1 } },
      });
      if (!product) throw new BadRequestException(`Товар ${item.productId} не найден или не активен`);
      if (product.kind === 'RAW') throw new BadRequestException(`«${product.name}» — сырьё, его нельзя продать в заказе`);
      if (!product.prices[0]) throw new BadRequestException(`У товара "${product.name}" не задана цена`);

      const quantity = new Prisma.Decimal(item.quantity);
      const available = await this.stock.getAvailable(this.prisma, dto.warehouseId, item.productId);
      if (available.lessThan(quantity)) {
        throw new BadRequestException(`Недостаточно остатка "${product.name}" (доступно: ${available.toString()})`);
      }

      const listPrice = product.prices[0].price;
      const price = item.price !== undefined ? new Prisma.Decimal(item.price) : (clientPrices.get(product.id) ?? listPrice);
      itemsData.push({ productId: product.id, quantity, unit: product.unit, price, listPrice, amount: price.mul(quantity) });
    }

    const order = await this.createWithRetry(user, dto, legalEntity.id, itemsData);

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'CREATE',
      resource: 'Order',
      resourceId: order.id,
      after: order,
    });

    // §41 "новый заказ": only worth telling the manager when someone else created it for them.
    if (order.assignedManagerId !== user.id) {
      await this.notifications.notify({
        organizationId: user.organizationId,
        userId: order.assignedManagerId,
        type: 'order.new',
        title: `Новый заказ ${order.orderNumber}`,
        message: `${user.fullName} создал(а) заказ ${order.orderNumber} для клиента «${order.client.name}».`,
        resource: 'Order',
        resourceId: order.id,
      });
    }

    return order;
  }

  private async createWithRetry(
    user: AuthenticatedUser,
    dto: CreateOrderDto,
    legalEntityId: string,
    itemsData: { productId: string; quantity: Prisma.Decimal; unit: string; price: Prisma.Decimal; listPrice: Prisma.Decimal; amount: Prisma.Decimal }[],
    attempt = 0,
  ): Promise<OrderWithRelations> {
    const client = await this.prisma.client.findUniqueOrThrow({ where: { id: dto.clientId } });

    try {
      return await this.prisma.$transaction(async (tx) => {
        const count = await tx.order.count({ where: { organizationId: user.organizationId } });
        const orderNumber = `ORD-${String(count + 1).padStart(5, '0')}`;

        return tx.order.create({
          data: {
            organizationId: user.organizationId,
            orderNumber,
            clientId: dto.clientId,
            legalEntityId,
            assignedManagerId: dto.assignedManagerId ?? user.id,
            warehouseId: dto.warehouseId,
            outletId: dto.outletId,
            regionId: client.regionId,
            comment: dto.comment,
            vehicleNumber: dto.vehicleNumber?.trim() || null,
            packaging: dto.packaging ?? null,
            desiredShipmentDate: dto.desiredShipmentDate ? new Date(dto.desiredShipmentDate) : undefined,
            useBonus: dto.useBonus ?? false,
            items: { create: itemsData },
          },
          include: WITH_RELATIONS,
        });
      });
    } catch (err) {
      // Order number race: two concurrent creates computed the same count. Retry a few times
      // rather than reaching for a dedicated DB sequence for this MVP's traffic level.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002' && attempt < 3) {
        return this.createWithRetry(user, dto, legalEntityId, itemsData, attempt + 1);
      }
      throw err;
    }
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateOrderDto) {
    const before = await this.findOne(user, id, 'orders.edit');
    if (before.status !== 'DRAFT') {
      throw new ConflictException('Изменять напрямую можно только черновик — для подтверждённого заказа используйте /request-edit (§37)');
    }

    const order = await this.prisma.order.update({
      where: { id },
      data: {
        comment: dto.comment,
        desiredShipmentDate: dto.desiredShipmentDate ? new Date(dto.desiredShipmentDate) : undefined,
      },
      include: WITH_RELATIONS,
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'UPDATE',
      resource: 'Order',
      resourceId: order.id,
      before,
      after: order,
    });

    return order;
  }

  /** Which truck comes for the goods. Unlike the order's contents this is logistics, not a
   * commitment — it changes on the day ("приедет другая машина"), so it needs no approval and
   * stays editable until the order is finished. */
  async setVehicle(user: AuthenticatedUser, id: string, vehicleNumber: string) {
    const before = await this.findOne(user, id, 'orders.edit');
    if (before.status === 'CLOSED' || before.status === 'CANCELLED' || before.status === 'REJECTED') {
      throw new ConflictException('Заказ уже завершён — машину изменить нельзя');
    }
    const order = await this.prisma.order.update({
      where: { id },
      data: { vehicleNumber: vehicleNumber.trim() || null },
      include: WITH_RELATIONS,
    });
    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'UPDATE',
      resource: 'Order',
      resourceId: id,
      before: { vehicleNumber: before.vehicleNumber },
      after: { vehicleNumber: order.vehicleNumber },
    });
    return order;
  }

  /** Trucks this client's earlier orders named, the most recent first — suggestions for the
   * order form. Within the caller's own §10 view of orders. */
  async clientVehicles(user: AuthenticatedUser, clientId: string): Promise<string[]> {
    const rows = await this.prisma.order.findMany({
      where: {
        organizationId: user.organizationId,
        clientId,
        vehicleNumber: { not: null },
        ...buildScopeWhere(user, 'orders.view', SCOPE_FIELDS),
      },
      select: { vehicleNumber: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return [...new Set(rows.map((r) => r.vehicleNumber!))].slice(0, 10);
  }

  /** §35: confirming computes долг+подтверждённые заказы+новый заказ against the legal entity's
   * current credit limit. Within limit (or no limit set) → reserves immediately (§25). Over limit
   * → automatically routed to Approval instead of failing outright, per §35's own wording. */
  async confirm(user: AuthenticatedUser, id: string) {
    const before = await this.findOne(user, id, 'orders.confirm');
    if (before.status !== 'DRAFT') {
      throw new ConflictException(`Нельзя подтвердить заказ в статусе ${before.status}`);
    }

    const overLimit = await this.checkCreditLimitExceeded(before.legalEntityId, before.items);
    if (overLimit) {
      const { order, approval } = await this.prisma.$transaction(async (tx) => {
        const createdApproval = await tx.approval.create({
          data: {
            organizationId: user.organizationId,
            type: 'CREDIT_LIMIT_EXCEEDED',
            requestedById: user.id,
            reason: `Превышение кредитного лимита юрлица при подтверждении заказа ${before.orderNumber}`,
            resource: 'Order',
            resourceId: before.id,
          },
        });
        const updated = await tx.order.update({ where: { id }, data: { status: 'PENDING_APPROVAL' }, include: WITH_RELATIONS });
        return { order: updated, approval: createdApproval };
      });

      await this.audit.record({
        organizationId: user.organizationId,
        userId: user.id,
        action: 'SUBMIT_APPROVAL',
        resource: 'Order',
        resourceId: order.id,
        before,
        after: order,
      });

      await this.notifyNewApproval(
        user,
        approval.id,
        `Заказ ${before.orderNumber} превышает кредитный лимит юрлица «${before.legalEntity.name}».`,
      );

      return order;
    }

    return this.applyConfirmReservation(user.organizationId, user.id, before);
  }

  /** Raw reserve-and-confirm, with no status precondition or credit check — callable directly
   * (within confirm(), already past the check) or from ApprovalsService once over-limit is
   * approved. `actorId` is whoever triggered this specific transition (may differ from the
   * order's own requester, e.g. an approver). */
  async applyConfirmReservation(
    organizationId: string,
    actorId: string,
    before: OrderWithRelations,
  ) {
    const order = await this.prisma.$transaction(async (tx) => {
      for (const item of before.items) {
        await this.stock.reserve(tx, before.warehouseId, item.productId, item.quantity);
      }
      return tx.order.update({ where: { id: before.id }, data: { status: 'CONFIRMED' }, include: WITH_RELATIONS });
    });

    await this.audit.record({
      organizationId,
      userId: actorId,
      action: 'CONFIRM',
      resource: 'Order',
      resourceId: order.id,
      before,
      after: order,
    });

    await this.notifyOrderStatusChanged(order, actorId);
    await this.warnIfApproachingCreditLimit(order, actorId);

    return order;
  }

  /** §25/§36: a DRAFT order (nothing committed yet) cancels immediately. A CONFIRMED order holds
   * a real reservation and a customer-facing commitment, so §36 requires routing it through
   * Approval instead — the order stays CONFIRMED until decided. */
  async cancel(user: AuthenticatedUser, id: string, dto: CancelOrderDto) {
    const before = await this.findOne(user, id, 'orders.cancel');
    if (before.status !== 'DRAFT' && before.status !== 'CONFIRMED') {
      throw new ConflictException(`Нельзя отменить заказ в статусе ${before.status}`);
    }

    if (before.status === 'DRAFT') {
      return this.applyCancelDirect(user.organizationId, user.id, before);
    }

    if (!dto.reason) {
      throw new BadRequestException('Для отмены подтверждённого заказа нужно указать причину (reason)');
    }

    const approval = await this.prisma.approval.create({
      data: {
        organizationId: user.organizationId,
        type: 'ORDER_CANCEL',
        requestedById: user.id,
        reason: dto.reason,
        resource: 'Order',
        resourceId: before.id,
      },
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'SUBMIT_APPROVAL',
      resource: 'Order',
      resourceId: before.id,
      before,
      after: { ...before, pendingCancelReason: dto.reason },
    });

    await this.notifyNewApproval(user, approval.id, `Запрос на отмену заказа ${before.orderNumber}: ${dto.reason}`);

    return before;
  }

  /** Raw release-and-cancel. Used for direct DRAFT cancellation and by ApprovalsService once an
   * ORDER_CANCEL approval is granted. */
  async applyCancelDirect(
    organizationId: string,
    actorId: string,
    before: OrderWithRelations,
  ) {
    const order = await this.prisma.$transaction(async (tx) => {
      if (before.status === 'CONFIRMED') {
        for (const item of before.items) {
          await this.stock.release(tx, before.warehouseId, item.productId, item.quantity);
        }
      }
      return tx.order.update({ where: { id: before.id }, data: { status: 'CANCELLED' }, include: WITH_RELATIONS });
    });

    await this.audit.record({
      organizationId,
      userId: actorId,
      action: 'CANCEL',
      resource: 'Order',
      resourceId: order.id,
      before,
      after: order,
    });

    await this.notifyOrderStatusChanged(order, actorId);

    return order;
  }

  /** The order list's "Изменить". Truck, packaging — logistics, changed at once while the order
   * is open. A draft's comment and quantities too: nothing is reserved or owed yet. A confirmed
   * order's comment and quantities move stock reservations and the client's exposure, so §37
   * applies: they become an ORDER_EDIT approval and change only once it is granted. */
  async updateDetails(user: AuthenticatedUser, id: string, dto: UpdateOrderDetailsDto) {
    const before = await this.findOne(user, id, 'orders.edit');
    if (['CLOSED', 'CANCELLED', 'REJECTED'].includes(before.status)) {
      throw new ConflictException('Заказ уже завершён — изменить его нельзя');
    }

    const direct: Prisma.OrderUpdateInput = {};
    if (dto.vehicleNumber !== undefined) direct.vehicleNumber = dto.vehicleNumber.trim() || null;
    if (dto.packaging !== undefined) direct.packaging = dto.packaging || null;

    const changedItems = (dto.items ?? []).filter((input) => {
      const line = before.items.find((i) => i.id === input.orderItemId);
      if (!line) throw new BadRequestException('Позиция не найдена в этом заказе');
      return !line.quantity.equals(input.quantity);
    });
    const commentChanged = dto.comment !== undefined && (dto.comment.trim() || null) !== before.comment;

    let approvalRequested = false;
    if (before.status === 'DRAFT') {
      if (commentChanged) direct.comment = dto.comment!.trim() || null;
    } else if (changedItems.length || commentChanged) {
      if (before.status === 'PENDING_APPROVAL') {
        throw new ConflictException('Заказ ждёт решения по лимиту — менять количество можно после него');
      }
      if (!dto.reason?.trim()) throw new BadRequestException('Укажите причину — изменение подтверждённого заказа уходит на согласование');
      const shipped = await this.shippedByItem(before.id);
      for (const input of changedItems) {
        const line = before.items.find((i) => i.id === input.orderItemId)!;
        const already = shipped.get(line.id) ?? new Prisma.Decimal(0);
        if (already.greaterThan(input.quantity)) {
          throw new BadRequestException(`«${line.product.name}»: уже отгружено ${already.toString()} — меньше нельзя`);
        }
      }
      const summary = changedItems
        .map((input) => {
          const line = before.items.find((i) => i.id === input.orderItemId)!;
          return `${line.product.name}: ${line.quantity.toString()} → ${input.quantity} ${line.unit}`;
        })
        .concat(commentChanged ? [`комментарий: «${dto.comment!.trim()}»`] : [])
        .join('; ');
      const payload: EditPayload = {
        ...(changedItems.length ? { items: changedItems } : {}),
        ...(commentChanged ? { comment: dto.comment!.trim() } : {}),
      };
      const approval = await this.prisma.approval.create({
        data: {
          organizationId: user.organizationId,
          type: 'ORDER_EDIT',
          requestedById: user.id,
          reason: `${dto.reason.trim()} (${summary})`,
          resource: 'Order',
          resourceId: before.id,
          payload: { ...payload },
        },
      });
      await this.notifyNewApproval(user, approval.id, `Запрос на изменение заказа ${before.orderNumber}: ${summary}`);
      approvalRequested = true;
    }

    const order = await this.prisma.$transaction(async (tx) => {
      if (before.status === 'DRAFT') {
        for (const input of changedItems) {
          const line = before.items.find((i) => i.id === input.orderItemId)!;
          await tx.orderItem.update({ where: { id: line.id }, data: { quantity: input.quantity, amount: line.price.mul(input.quantity) } });
        }
      }
      return tx.order.update({ where: { id }, data: direct, include: WITH_RELATIONS });
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'UPDATE',
      resource: 'Order',
      resourceId: id,
      before,
      after: order,
    });
    return { order, approvalRequested };
  }

  private async shippedByItem(orderId: string) {
    const rows = await this.prisma.shipmentItem.findMany({ where: { shipment: { orderId } }, select: { orderItemId: true, quantity: true } });
    const map = new Map<string, Prisma.Decimal>();
    for (const r of rows) map.set(r.orderItemId, (map.get(r.orderItemId) ?? new Prisma.Decimal(0)).add(r.quantity));
    return map;
  }

  /** §37: a manager cannot edit a confirmed order directly — this only files the request. */
  async requestEdit(user: AuthenticatedUser, id: string, dto: RequestEditDto) {
    const order = await this.findOne(user, id, 'orders.edit');
    if (order.status !== 'CONFIRMED') {
      throw new ConflictException('Запрос на изменение применим только к подтверждённому заказу');
    }

    const payload: EditPayload = { comment: dto.comment, desiredShipmentDate: dto.desiredShipmentDate };

    const approval = await this.prisma.approval.create({
      data: {
        organizationId: user.organizationId,
        type: 'ORDER_EDIT',
        requestedById: user.id,
        reason: dto.reason,
        resource: 'Order',
        resourceId: order.id,
        payload: { ...payload },
      },
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'SUBMIT_APPROVAL',
      resource: 'Order',
      resourceId: order.id,
      before: order,
      after: { ...order, pendingEdit: payload },
    });

    await this.notifyNewApproval(user, approval.id, `Запрос на изменение заказа ${order.orderNumber}: ${dto.reason}`);

    return approval;
  }

  /** Applies an approved ORDER_EDIT payload. All old/new values are in the Audit Log (§37). */
  async applyEditPayload(organizationId: string, actorId: string, orderId: string, payload: EditPayload) {
    const before = await this.findOneUnscoped(organizationId, orderId);
    const shipped = payload.items?.length ? await this.shippedByItem(orderId) : new Map<string, Prisma.Decimal>();
    const order = await this.prisma.$transaction(async (tx) => {
      // new quantities: the reservation follows the difference (what is not shipped yet is reserved)
      const reserved = before.status === 'CONFIRMED' || before.status === 'PARTIALLY_SHIPPED' || before.status === 'READY_TO_SHIP';
      for (const input of payload.items ?? []) {
        const line = before.items.find((i) => i.id === input.orderItemId);
        if (!line) continue;
        const next = new Prisma.Decimal(input.quantity);
        if ((shipped.get(line.id) ?? new Prisma.Decimal(0)).greaterThan(next)) {
          throw new BadRequestException(`«${line.product.name}»: уже отгружено больше, чем ${input.quantity}`);
        }
        const delta = next.sub(line.quantity);
        if (reserved && delta.greaterThan(0)) await this.stock.reserve(tx, before.warehouseId, line.productId, delta);
        if (reserved && delta.lessThan(0)) await this.stock.release(tx, before.warehouseId, line.productId, delta.neg());
        await tx.orderItem.update({ where: { id: line.id }, data: { quantity: next, amount: line.price.mul(next) } });
      }
      // everything now shipped → the order is done
      let status = before.status;
      if (payload.items?.length && before.status === 'PARTIALLY_SHIPPED') {
        const items = await tx.orderItem.findMany({ where: { orderId } });
        if (items.every((i) => (shipped.get(i.id) ?? new Prisma.Decimal(0)).greaterThanOrEqualTo(i.quantity))) status = 'CLOSED';
      }
      return tx.order.update({
        where: { id: orderId },
        data: {
          status,
          ...(payload.comment !== undefined ? { comment: payload.comment } : {}),
          ...(payload.desiredShipmentDate !== undefined ? { desiredShipmentDate: new Date(payload.desiredShipmentDate) } : {}),
        },
        include: WITH_RELATIONS,
      });
    });

    await this.audit.record({
      organizationId,
      userId: actorId,
      action: 'UPDATE',
      resource: 'Order',
      resourceId: order.id,
      before,
      after: order,
    });

    return order;
  }

  /** A rejected CREDIT_LIMIT_EXCEEDED approval moves the order to REJECTED (§23). */
  async markRejected(organizationId: string, actorId: string, orderId: string) {
    const before = await this.findOneUnscoped(organizationId, orderId);
    const order = await this.prisma.order.update({
      where: { id: orderId },
      data: { status: 'REJECTED' },
      include: WITH_RELATIONS,
    });

    await this.audit.record({
      organizationId,
      userId: actorId,
      action: 'REJECT',
      resource: 'Order',
      resourceId: order.id,
      before,
      after: order,
    });

    await this.notifyOrderStatusChanged(order, actorId);

    return order;
  }

  async getForApproval(organizationId: string, orderId: string) {
    return this.findOneUnscoped(organizationId, orderId);
  }

  /** §41 "новое согласование": tells every approver except the person who filed the request. */
  private async notifyNewApproval(user: AuthenticatedUser, approvalId: string, message: string) {
    await this.notifications.notifyUsersWithPermission(
      user.organizationId,
      'approvals.approve',
      { type: 'approval.new', title: 'Новое согласование', message, resource: 'Approval', resourceId: approvalId },
      user.id,
    );
  }

  /** §41 "изменение статуса": tells the order's manager, unless they made the change themselves.
   * Public so ShipmentsService can report PARTIALLY_SHIPPED/CLOSED through the same path. */
  async notifyOrderStatusChanged(
    order: { id: string; organizationId: string; orderNumber: string; status: string; assignedManagerId: string },
    actorId: string,
  ) {
    if (order.assignedManagerId === actorId) return;
    await this.notifications.notify({
      organizationId: order.organizationId,
      userId: order.assignedManagerId,
      type: 'order.status_changed',
      title: `Заказ ${order.orderNumber}: ${label(ORDER_STATUS_LABELS, order.status)}`,
      message: `Статус заказа ${order.orderNumber} изменён на «${label(ORDER_STATUS_LABELS, order.status)}».`,
      resource: 'Order',
      resourceId: order.id,
    });
  }

  /** §41 "приближение к кредитному лимиту": after a confirmation, tells whoever manages credit
   * limits once the legal entity's committed exposure reaches CREDIT_LIMIT_WARNING_RATIO. */
  private async warnIfApproachingCreditLimit(order: OrderWithRelations, actorId: string) {
    const limit = await this.creditLimits.getCurrentAmount(order.legalEntityId);
    if (!limit || limit.amount.lessThanOrEqualTo(0)) return;

    const exposure = await this.committedExposure(order.legalEntityId);
    if (exposure.lessThan(limit.amount.mul(CREDIT_LIMIT_WARNING_RATIO))) return;

    // Above 100% is reachable too: an over-limit order that an approver let through.
    const exceeded = exposure.greaterThan(limit.amount);
    const percent = exposure.div(limit.amount).mul(100).toFixed(0);
    await this.notifications.notifyUsersWithPermission(
      order.organizationId,
      'finance.credit_limit.edit',
      {
        type: exceeded ? 'credit_limit.exceeded' : 'credit_limit.approaching',
        title: `Кредитный лимит ${exceeded ? 'превышен' : 'почти исчерпан'}: ${order.legalEntity.name}`,
        message: `После заказа ${order.orderNumber} использовано ${percent}% кредитного лимита юрлица «${order.legalEntity.name}».`,
        resource: 'LegalEntity',
        resourceId: order.legalEntityId,
      },
      actorId,
    );
  }

  /** текущая задолженность (§28/§29 — the Finance ledger, sum of this legal entity's
   * FinancialTransaction rows) + подтверждённые-но-не-отгруженные заказы (the *unshipped remainder*
   * of CONFIRMED/PARTIALLY_SHIPPED orders — using an order's full value here would double-count
   * the part that already became real debt via a shipment). Public for the dashboard's
   * "кредитные лимиты" attention block, which must agree with this check. */
  async committedExposure(legalEntityId: string): Promise<Prisma.Decimal> {
    const currentDebt = await this.finance.getLegalEntityDebt(this.prisma, legalEntityId);

    const openOrders = await this.prisma.order.findMany({
      where: { legalEntityId, status: { in: ['CONFIRMED', 'PARTIALLY_SHIPPED'] } },
      include: { items: { include: { shipmentItems: true } } },
    });
    const unshippedTotal = openOrders.reduce((sum, o) => {
      const orderUnshipped = o.items.reduce((s, item) => {
        const shipped = item.shipmentItems.reduce((ss, si) => ss.add(si.quantity), new Prisma.Decimal(0));
        const remaining = Prisma.Decimal.max(0, item.quantity.sub(shipped));
        return s.add(item.price.mul(remaining));
      }, new Prisma.Decimal(0));
      return sum.add(orderUnshipped);
    }, new Prisma.Decimal(0));

    return currentDebt.add(unshippedTotal);
  }

  /** "Хватит ли лимита?" — the §35 check, run *before* the order exists, so the manager sees while
   * typing whether it will go to approval. Same figures as confirm() uses: nothing here can
   * disagree with what happens when the order is confirmed.
   *
   * The money figures (debt, limit, headroom) are finance data: they are returned only to someone
   * who may see this legal entity's debt (`finance.debt.view` within its §10 scope). Everyone
   * else gets the order total and the yes/no answer, which confirming would reveal anyway. */
  async previewCredit(user: AuthenticatedUser, dto: CreditPreviewDto) {
    const legalEntity = await this.prisma.legalEntity.findFirst({
      where: {
        id: dto.legalEntityId,
        client: { organizationId: user.organizationId, ...buildScopeWhere(user, 'clients.view', SCOPE_FIELDS) },
      },
      select: { id: true, clientId: true },
    });
    if (!legalEntity) throw new NotFoundException('Юридическое лицо не найдено');

    let orderTotal = new Prisma.Decimal(0);
    const clientPrices = await this.clientTerms.currentPrices(legalEntity.clientId);
    for (const item of dto.items) {
      const product = await this.prisma.product.findFirst({
        where: { id: item.productId, organizationId: user.organizationId, status: 'ACTIVE' },
        include: { prices: { orderBy: { effectiveFrom: 'desc' }, take: 1 } },
      });
      if (!product) throw new BadRequestException(`Товар ${item.productId} не найден или не активен`);
      const price = item.price !== undefined ? new Prisma.Decimal(item.price) : (clientPrices.get(product.id) ?? product.prices[0]?.price);
      if (price) orderTotal = orderTotal.add(price.mul(item.quantity));
    }

    const limit = await this.creditLimits.getCurrentAmount(legalEntity.id);
    const debt = await this.finance.getLegalEntityDebt(this.prisma, legalEntity.id);
    const exposure = await this.committedExposure(legalEntity.id);
    const projected = exposure.add(orderTotal);
    const needsApproval = limit ? projected.greaterThan(limit.amount) : false;

    const maySeeFinance =
      (await this.prisma.client.count({
        where: { id: legalEntity.clientId, ...buildScopeWhere(user, 'finance.debt.view', SCOPE_FIELDS) },
      })) > 0;

    return {
      orderTotal: orderTotal.toNumber(),
      needsApproval,
      finance: maySeeFinance
        ? {
            debt: debt.toNumber(),
            // confirmed but not yet shipped: not debt yet, but already promised against the limit
            reserved: exposure.sub(debt).toNumber(),
            limit: limit ? limit.amount.toNumber() : null,
            available: limit ? Prisma.Decimal.max(0, limit.amount.sub(exposure)).toNumber() : null,
            shortfall: limit && needsApproval ? projected.sub(limit.amount).toNumber() : 0,
          }
        : null,
    };
  }

  /** §35's formula: committedExposure() + новый заказ, against the legal entity's current limit.
   * No credit limit configured for the legal entity ⇒ unrestricted. */
  private async checkCreditLimitExceeded(
    legalEntityId: string,
    items: { price: Prisma.Decimal; quantity: Prisma.Decimal }[],
  ): Promise<boolean> {
    const limit = await this.creditLimits.getCurrentAmount(legalEntityId);
    if (!limit) return false;

    const newOrderTotal = items.reduce((sum, i) => sum.add(i.price.mul(i.quantity)), new Prisma.Decimal(0));
    const projected = (await this.committedExposure(legalEntityId)).add(newOrderTotal);
    return projected.greaterThan(limit.amount);
  }
}
