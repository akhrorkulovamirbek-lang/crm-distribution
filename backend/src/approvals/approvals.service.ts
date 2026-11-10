import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { OrdersService, type EditPayload } from '../orders/orders.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { DecideApprovalDto } from './dto/decide-approval.dto.js';

const WITH_RELATIONS = {
  requestedBy: { select: { id: true, fullName: true, login: true } },
  approver: { select: { id: true, fullName: true, login: true } },
} as const;

export interface ApprovalFilters {
  status?: string;
  /** §61's two screen tabs: "Мне на согласование" vs "Мои запросы". */
  filter?: 'requested' | 'to-approve';
}

@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ordersService: OrdersService,
    private readonly notifications: NotificationsService,
  ) {}

  findAll(user: AuthenticatedUser, filters: ApprovalFilters) {
    return this.prisma.approval.findMany({
      where: {
        organizationId: user.organizationId,
        ...(filters.status ? { status: filters.status as never } : {}),
        ...(filters.filter === 'requested' ? { requestedById: user.id } : {}),
        ...(filters.filter === 'to-approve' ? { status: 'PENDING' } : {}),
      },
      include: WITH_RELATIONS,
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(user: AuthenticatedUser, id: string) {
    const approval = await this.prisma.approval.findFirst({
      where: { id, organizationId: user.organizationId },
      include: WITH_RELATIONS,
    });
    if (!approval) throw new NotFoundException('Согласование не найдено');
    return approval;
  }

  async approve(user: AuthenticatedUser, id: string, dto: DecideApprovalDto) {
    const approval = await this.loadPending(user, id);

    if (approval.resource === 'Order') {
      const order = await this.ordersService.getForApproval(user.organizationId, approval.resourceId);
      switch (approval.type) {
        case 'CREDIT_LIMIT_EXCEEDED':
          await this.ordersService.applyConfirmReservation(user.organizationId, user.id, order);
          break;
        case 'ORDER_CANCEL':
          await this.ordersService.applyCancelDirect(user.organizationId, user.id, order);
          break;
        case 'ORDER_EDIT':
          await this.ordersService.applyEditPayload(
            user.organizationId,
            user.id,
            approval.resourceId,
            (approval.payload ?? {}) as EditPayload,
          );
          break;
        default:
          throw new BadRequestException(`Применение согласования типа ${approval.type} ещё не реализовано`);
      }
    }

    return this.decide(user, approval.id, 'APPROVED', dto.comment);
  }

  async reject(user: AuthenticatedUser, id: string, dto: DecideApprovalDto) {
    const approval = await this.loadPending(user, id);

    // §23: a rejected over-limit confirm moves the order to REJECTED. ORDER_EDIT/ORDER_CANCEL
    // rejections simply drop the proposed change — the order itself was never touched.
    if (approval.resource === 'Order' && approval.type === 'CREDIT_LIMIT_EXCEEDED') {
      await this.ordersService.markRejected(user.organizationId, user.id, approval.resourceId);
    }

    return this.decide(user, approval.id, 'REJECTED', dto.comment);
  }

  private async loadPending(user: AuthenticatedUser, id: string) {
    const approval = await this.prisma.approval.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!approval) throw new NotFoundException('Согласование не найдено');
    if (approval.status !== 'PENDING') {
      throw new BadRequestException('Согласование уже рассмотрено');
    }
    return approval;
  }

  private async decide(
    user: AuthenticatedUser,
    id: string,
    status: 'APPROVED' | 'REJECTED',
    comment: string | undefined,
  ) {
    const updated = await this.prisma.approval.update({
      where: { id },
      data: { status, approverId: user.id, decidedAt: new Date(), decisionComment: comment },
      include: WITH_RELATIONS,
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: status,
      resource: 'Approval',
      resourceId: updated.id,
      after: updated,
    });

    // §41 "согласование одобрено / отклонено" — unless the requester decided their own request.
    if (updated.requestedById !== user.id) {
      const verdict = status === 'APPROVED' ? 'одобрено' : 'отклонено';
      await this.notifications.notify({
        organizationId: user.organizationId,
        userId: updated.requestedById,
        type: status === 'APPROVED' ? 'approval.approved' : 'approval.rejected',
        title: `Согласование ${verdict}`,
        message: `${user.fullName}: «${updated.reason}» — ${verdict}${comment ? `. Комментарий: ${comment}` : ''}`,
        resource: 'Approval',
        resourceId: updated.id,
      });
    }

    return updated;
  }
}
