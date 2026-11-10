import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

export interface AuditEntry {
  organizationId: string;
  userId: string | null;
  action: string;
  resource: string;
  resourceId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(entry: AuditEntry): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        organizationId: entry.organizationId,
        userId: entry.userId,
        action: entry.action,
        resource: entry.resource,
        resourceId: entry.resourceId ?? null,
        beforeValue: entry.before === undefined ? undefined : (entry.before as object),
        afterValue: entry.after === undefined ? undefined : (entry.after as object),
        ip: entry.ip ?? null,
      },
    });
  }

  list(organizationId: string, filters: { resource?: string; limit?: number }) {
    return this.prisma.auditLog.findMany({
      where: {
        organizationId,
        ...(filters.resource ? { resource: filters.resource } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(filters.limit ?? 100, 500),
      include: { user: { select: { id: true, fullName: true, login: true } } },
    });
  }
}
