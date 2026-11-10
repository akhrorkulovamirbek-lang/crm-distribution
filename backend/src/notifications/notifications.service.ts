import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { TelegramService } from '../telegram/telegram.service.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';

export interface NotificationInput {
  organizationId: string;
  userId: string;
  type: string;
  title: string;
  message: string;
  resource?: string;
  resourceId?: string;
}

export type BroadcastInput = Omit<NotificationInput, 'organizationId' | 'userId'>;

export interface NotificationFilters {
  isRead?: boolean;
}

/** §41. Every notification is stored for the in-CRM list; a copy goes to Telegram for recipients
 * who linked a chat and asked for that kind of event (TelegramService.deliver).
 *
 * Sending is best-effort: callers notify *after* their own transaction has committed, so a
 * failure here is logged and swallowed rather than turning a successful order/approval/shipment
 * into a 500. */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
  ) {}

  async notify(input: NotificationInput): Promise<void> {
    try {
      await this.prisma.notification.create({ data: input });
      void this.telegram.deliver([input.userId], input); // not awaited: Telegram may be slow
    } catch (err) {
      this.logger.warn(`Не удалось создать уведомление ${input.type}: ${String(err)}`);
    }
  }

  /** Notifies every active user whose role holds `permissionCode` (e.g. all approvers).
   * `excludeUserId` skips the person who triggered the event. */
  async notifyUsersWithPermission(
    organizationId: string,
    permissionCode: string,
    input: BroadcastInput,
    excludeUserId?: string,
  ): Promise<void> {
    try {
      await this.broadcast(organizationId, permissionCode, input, excludeUserId);
    } catch (err) {
      this.logger.warn(`Не удалось разослать уведомление ${input.type}: ${String(err)}`);
    }
  }

  private async broadcast(
    organizationId: string,
    permissionCode: string,
    input: BroadcastInput,
    excludeUserId?: string,
  ) {
    const recipients = await this.prisma.user.findMany({
      where: {
        organizationId,
        status: 'ACTIVE',
        role: { permissions: { some: { permissionCode } } },
        ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
      },
      select: { id: true },
    });
    if (recipients.length === 0) return;

    await this.prisma.notification.createMany({
      data: recipients.map((recipient) => ({
        organizationId,
        userId: recipient.id,
        type: input.type,
        title: input.title,
        message: input.message,
        resource: input.resource,
        resourceId: input.resourceId,
      })),
    });
    void this.telegram.deliver(
      recipients.map((recipient) => recipient.id),
      input,
    );
  }

  findAll(user: AuthenticatedUser, filters: NotificationFilters) {
    return this.prisma.notification.findMany({
      where: {
        userId: user.id,
        ...(filters.isRead === undefined ? {} : { isRead: filters.isRead }),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  countUnread(user: AuthenticatedUser) {
    return this.prisma.notification.count({ where: { userId: user.id, isRead: false } });
  }

  async markRead(user: AuthenticatedUser, id: string) {
    const notification = await this.prisma.notification.findFirst({ where: { id, userId: user.id } });
    if (!notification) throw new NotFoundException('Уведомление не найдено');
    return this.prisma.notification.update({ where: { id }, data: { isRead: true } });
  }

  async markAllRead(user: AuthenticatedUser) {
    const result = await this.prisma.notification.updateMany({
      where: { userId: user.id, isRead: false },
      data: { isRead: true },
    });
    return { updated: result.count };
  }
}
