import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { OWNER_REGION_FIELDS, buildScopeWhere } from '../permissions/permission-scope.helper.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { CreateCreditLimitDto } from './dto/create-credit-limit.dto.js';

@Injectable()
export class CreditLimitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Credit limits follow the client the legal entity belongs to: only those inside the user's
   * organization and their §10 scope for `permissionCode`. */
  private scopedLegalEntity(user: AuthenticatedUser, permissionCode: string) {
    return {
      client: { organizationId: user.organizationId, ...buildScopeWhere(user, permissionCode, OWNER_REGION_FIELDS) },
    };
  }

  findAll(user: AuthenticatedUser, filters: { legalEntityId?: string }) {
    return this.prisma.creditLimit.findMany({
      where: {
        legalEntity: this.scopedLegalEntity(user, 'finance.debt.view'),
        ...(filters.legalEntityId ? { legalEntityId: filters.legalEntityId } : {}),
      },
      include: { createdBy: { select: { id: true, fullName: true, login: true } } },
      orderBy: { startDate: 'desc' },
    });
  }

  getCurrent(user: AuthenticatedUser, legalEntityId: string) {
    return this.prisma.creditLimit.findFirst({
      where: {
        legalEntityId,
        legalEntity: this.scopedLegalEntity(user, 'finance.debt.view'),
        status: 'ACTIVE',
        startDate: { lte: new Date() },
        OR: [{ endDate: null }, { endDate: { gte: new Date() } }],
      },
      include: { createdBy: { select: { id: true, fullName: true, login: true } } },
      orderBy: { startDate: 'desc' },
    });
  }

  /** For internal use (§35 check in orders.service.ts) — no permission gate, no response shaping. */
  getCurrentAmount(legalEntityId: string) {
    return this.prisma.creditLimit.findFirst({
      where: {
        legalEntityId,
        status: 'ACTIVE',
        startDate: { lte: new Date() },
        OR: [{ endDate: null }, { endDate: { gte: new Date() } }],
      },
      orderBy: { startDate: 'desc' },
    });
  }

  async create(user: AuthenticatedUser, legalEntityId: string, dto: CreateCreditLimitDto) {
    // Also the tenant check: without it a limit could be attached to another organization's
    // legal entity by id.
    const legalEntity = await this.prisma.legalEntity.findFirst({
      where: { id: legalEntityId, ...this.scopedLegalEntity(user, 'finance.credit_limit.edit') },
    });
    if (!legalEntity) throw new NotFoundException('Юридическое лицо не найдено');

    const creditLimit = await this.prisma.creditLimit.create({
      data: {
        legalEntityId,
        amount: dto.amount,
        startDate: dto.startDate ? new Date(dto.startDate) : new Date(),
        endDate: dto.endDate ? new Date(dto.endDate) : undefined,
        comment: dto.comment,
        createdByUserId: user.id,
      },
      include: { createdBy: { select: { id: true, fullName: true, login: true } } },
    });

    // §34: every change fixed in Audit Log.
    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'CREATE',
      resource: 'CreditLimit',
      resourceId: creditLimit.id,
      after: creditLimit,
    });

    return creditLimit;
  }
}
