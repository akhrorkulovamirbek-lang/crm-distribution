import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ClientsService } from '../clients/clients.service.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { CreateLegalEntityDto } from './dto/create-legal-entity.dto.js';
import { UpdateLegalEntityDto } from './dto/update-legal-entity.dto.js';

@Injectable()
export class LegalEntitiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly clientsService: ClientsService,
  ) {}

  async findAllForClient(user: AuthenticatedUser, clientId: string) {
    await this.clientsService.findOne(user, clientId); // enforces §10 scope + tenant check
    return this.prisma.legalEntity.findMany({ where: { clientId }, orderBy: { createdAt: 'desc' } });
  }

  async findOne(user: AuthenticatedUser, id: string, actionPermission?: string) {
    const entity = await this.prisma.legalEntity.findUnique({ where: { id } });
    if (!entity) throw new NotFoundException('Юридическое лицо не найдено');
    await this.clientsService.findOne(user, entity.clientId, actionPermission); // enforces §10 scope + tenant check
    return entity;
  }

  /** `actionPermission`: adding a legal entity changes the client, so the route's `clients.edit`
   * scope applies; the import reaches here under `clients.create` instead. */
  async create(user: AuthenticatedUser, clientId: string, dto: CreateLegalEntityDto, actionPermission = 'clients.edit') {
    await this.clientsService.findOne(user, clientId, actionPermission);

    const entity = await this.prisma.legalEntity.create({
      data: {
        clientId,
        name: dto.name,
        inn: dto.inn,
        legalAddress: dto.legalAddress,
        bankAccount: dto.bankAccount,
        bank: dto.bank,
        mfo: dto.mfo,
        contractNumber: dto.contractNumber,
        // "2026-01-15" passes @IsDateString but Prisma wants a full DateTime
        contractDate: dto.contractDate ? new Date(dto.contractDate) : undefined,
      },
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'CREATE',
      resource: 'LegalEntity',
      resourceId: entity.id,
      after: entity,
    });

    return entity;
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateLegalEntityDto) {
    const before = await this.findOne(user, id, 'clients.edit');
    const entity = await this.prisma.legalEntity.update({ where: { id }, data: { ...dto, ...(dto.contractDate !== undefined ? { contractDate: dto.contractDate ? new Date(dto.contractDate) : null } : {}) } });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'UPDATE',
      resource: 'LegalEntity',
      resourceId: entity.id,
      before,
      after: entity,
    });

    return entity;
  }
}
