import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { assertCreatableInScope, buildActionScopeWhere, buildScopeWhere } from '../permissions/permission-scope.helper.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { CreateClientDto } from './dto/create-client.dto.js';
import { UpdateClientDto } from './dto/update-client.dto.js';

const SCOPE_FIELDS = { ownerField: 'assignedManagerId', regionField: 'regionId' } as const;

const WITH_RELATIONS = {
  region: { select: { id: true, name: true } },
  assignedManager: { select: { id: true, fullName: true, login: true } },
  dealer: { select: { id: true, name: true } },
  _count: { select: { legalEntities: true, dealerClients: true } },
} as const;

export interface ClientFilters {
  status?: string;
  regionId?: string;
  assignedManagerId?: string;
  search?: string;
}

@Injectable()
export class ClientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  findAll(user: AuthenticatedUser, filters: ClientFilters) {
    const scopeWhere = buildScopeWhere(user, 'clients.view', SCOPE_FIELDS);
    return this.prisma.client.findMany({
      where: {
        organizationId: user.organizationId,
        ...scopeWhere,
        ...(filters.status ? { status: filters.status as never } : {}),
        ...(filters.regionId ? { regionId: filters.regionId } : {}),
        ...(filters.assignedManagerId ? { assignedManagerId: filters.assignedManagerId } : {}),
        ...(filters.search ? { name: { contains: filters.search, mode: 'insensitive' as const } } : {}),
      },
      include: WITH_RELATIONS,
      orderBy: { createdAt: 'desc' },
    });
  }

  /** `actionPermission`: when the caller is about to change the client (edit, archive, attach a
   * legal entity…), the client must also be inside that permission's own §10 scope. */
  async findOne(user: AuthenticatedUser, id: string, actionPermission?: string) {
    const scopeWhere = buildActionScopeWhere(user, 'clients.view', actionPermission, SCOPE_FIELDS);
    const client = await this.prisma.client.findFirst({
      where: { id, organizationId: user.organizationId, ...scopeWhere },
      include: {
        ...WITH_RELATIONS,
        legalEntities: true,
        dealerClients: {
          select: { id: true, name: true, phone: true, status: true, clientType: true, region: { select: { id: true, name: true } } },
          orderBy: { name: 'asc' },
        },
      },
    });
    if (!client) throw new NotFoundException('Клиент не найден');
    return client;
  }

  async create(user: AuthenticatedUser, dto: CreateClientDto) {
    assertCreatableInScope(
      user,
      'clients.create',
      { ownerId: dto.assignedManagerId ?? user.id, regionId: dto.regionId },
      'заводить клиентов',
    );

    if (dto.dealerId) await this.assertDealer(user, dto.dealerId);

    const client = await this.prisma.client.create({
      data: {
        dealerId: dto.dealerId || null,
        organizationId: user.organizationId,
        name: dto.name,
        regionId: dto.regionId,
        assignedManagerId: dto.assignedManagerId ?? user.id,
        clientType: dto.clientType,
        contactPerson: dto.contactPerson,
        phone: dto.phone,
        telegram: dto.telegram,
        comment: dto.comment,
      },
      include: WITH_RELATIONS,
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'CREATE',
      resource: 'Client',
      resourceId: client.id,
      after: client,
    });

    return client;
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateClientDto, actionPermission = 'clients.edit') {
    const before = await this.findOne(user, id, actionPermission);
    if (dto.dealerId !== undefined) {
      if (dto.dealerId) {
        if (dto.dealerId === id) throw new BadRequestException('Клиент не может быть дилером сам себе');
        if (before.dealerClients.length > 0) {
          throw new BadRequestException('У этого клиента есть свои клиенты — он сам дилер и не может работать через другого дилера');
        }
        await this.assertDealer(user, dto.dealerId);
      }
    }
    if (dto.clientType !== undefined && dto.clientType !== 'DEALER' && before.dealerClients.length > 0) {
      throw new BadRequestException('У этого дилера есть клиенты — сначала отвяжите их');
    }
    const client = await this.prisma.client.update({
      where: { id },
      data: { ...dto, ...(dto.dealerId !== undefined ? { dealerId: dto.dealerId || null } : {}) },
      include: WITH_RELATIONS,
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'UPDATE',
      resource: 'Client',
      resourceId: client.id,
      before,
      after: client,
    });

    return client;
  }

  /** Only a client of type «Дилер» that is not itself someone's customer can have customers —
   * the hierarchy is one level deep. */
  private async assertDealer(user: AuthenticatedUser, dealerId: string) {
    const dealer = await this.prisma.client.findFirst({
      where: { id: dealerId, organizationId: user.organizationId },
      select: { name: true, clientType: true, dealerId: true },
    });
    if (!dealer) throw new BadRequestException('Дилер не найден');
    if (dealer.clientType !== 'DEALER') throw new BadRequestException(`«${dealer.name}» не дилер — поставьте ему тип «Дилер»`);
    if (dealer.dealerId) throw new BadRequestException(`«${dealer.name}» сам работает через дилера`);
  }

  async archive(user: AuthenticatedUser, id: string) {
    return this.update(user, id, { status: 'ARCHIVED' }, 'clients.archive');
  }
}
