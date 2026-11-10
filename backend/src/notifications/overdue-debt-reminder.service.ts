import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service.js';
import { FinanceService } from '../finance/finance.service.js';
import { BUSINESS_TIME_ZONE } from '../common/period.js';
import { NotificationsService } from './notifications.service.js';

export const OVERDUE_NOTIFICATION_TYPE = 'debt.overdue';

/** A legal entity that stays overdue is brought up again after this many days — often enough to
 * not be forgotten, rarely enough to not become noise. (The spec names the event, not a cadence.) */
const REMIND_AGAIN_AFTER_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** "15 000 000" rather than "15000000.00" — this text is read by people, in the app and in Telegram. */
const money = (value: { toNumber(): number }) => value.toNumber().toLocaleString('ru-RU', { maximumFractionDigits: 2 });

/** §41 "просроченная задолженность". Unlike every other notification this one is caused by time
 * passing, not by somebody's action, so it runs on a schedule: every morning it looks for legal
 * entities with overdue debt (§30's FIFO aging — the same figures as the Задолженность screen)
 * and tells the people who are allowed to see that debt.
 *
 * Who is told: holders of `finance.debt.view`, each within their own §10 scope — "свои" only for
 * clients they manage, "регион" only for their region, "компания" for all. Nobody learns about a
 * debt they could not open on the screen. */
@Injectable()
export class OverdueDebtReminderService {
  private readonly logger = new Logger(OverdueDebtReminderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly finance: FinanceService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron('0 9 * * *', { timeZone: BUSINESS_TIME_ZONE })
  async runScheduled() {
    try {
      const result = await this.run();
      this.logger.log(`Просрочка: юрлиц ${result.overdueLegalEntities}, отправлено уведомлений ${result.notificationsSent}`);
    } catch (err) {
      // A failed morning run must not take the process down; tomorrow's run picks it up.
      this.logger.error(`Проверка просрочки не выполнена: ${String(err)}`);
    }
  }

  /** `organizationId` limits the run to one tenant (the manual trigger); the schedule covers all. */
  async run(organizationId?: string) {
    const legalEntities = await this.prisma.legalEntity.findMany({
      where: {
        financialTransactions: { some: {} },
        ...(organizationId ? { client: { organizationId } } : {}),
      },
      select: {
        id: true,
        name: true,
        client: { select: { name: true, organizationId: true, assignedManagerId: true, regionId: true } },
      },
    });

    const overdue = [];
    for (const legalEntity of legalEntities) {
      const debt = await this.finance.getDebtBreakdown(legalEntity.id);
      if (debt.overdueDebt.greaterThan(0)) overdue.push({ legalEntity, debt });
    }
    if (overdue.length === 0) return { overdueLegalEntities: 0, notificationsSent: 0 };

    const viewers = await this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        ...(organizationId ? { organizationId } : {}),
        role: { permissions: { some: { permissionCode: 'finance.debt.view' } } },
      },
      select: {
        id: true,
        organizationId: true,
        regionId: true,
        role: { select: { permissions: { where: { permissionCode: 'finance.debt.view' }, select: { scope: true } } } },
      },
    });

    const recent = await this.prisma.notification.findMany({
      where: { type: OVERDUE_NOTIFICATION_TYPE, createdAt: { gte: new Date(Date.now() - REMIND_AGAIN_AFTER_DAYS * DAY_MS) } },
      select: { userId: true, resourceId: true },
    });
    const alreadyTold = new Set(recent.map((n) => `${n.userId}|${n.resourceId}`));

    let notificationsSent = 0;
    for (const { legalEntity, debt } of overdue) {
      const { client } = legalEntity;
      for (const viewer of viewers) {
        if (viewer.organizationId !== client.organizationId) continue;

        const scope = viewer.role?.permissions[0]?.scope;
        if (scope === 'OWN' && viewer.id !== client.assignedManagerId) continue;
        if (scope === 'REGION' && viewer.regionId !== client.regionId) continue;
        if (alreadyTold.has(`${viewer.id}|${legalEntity.id}`)) continue;

        await this.notifications.notify({
          organizationId: client.organizationId,
          userId: viewer.id,
          type: OVERDUE_NOTIFICATION_TYPE,
          title: `Просрочена задолженность: ${legalEntity.name}`,
          message: `${legalEntity.name} (клиент «${client.name}»): просрочено ${money(debt.overdueDebt)}, дней просрочки — ${debt.daysOverdue}. Общий долг ${money(debt.totalDebt)}.`,
          resource: 'LegalEntity',
          resourceId: legalEntity.id,
        });
        notificationsSent++;
      }
    }

    return { overdueLegalEntities: overdue.length, notificationsSent };
  }
}
