import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { assertCreatableInScope, buildActionScopeWhere, buildScopeWhere } from '../permissions/permission-scope.helper.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { CreateOutletDto } from './dto/create-outlet.dto.js';
import { UpdateOutletDto } from './dto/update-outlet.dto.js';

const SCOPE_FIELDS = { ownerField: 'assignedManagerId', regionField: 'regionId' } as const;

const WITH_RELATIONS = {
  client: { select: { id: true, name: true } },
  region: { select: { id: true, name: true } },
  assignedManager: { select: { id: true, fullName: true, login: true } },
  legalEntity: { select: { id: true, name: true } },
} as const;

export interface OutletFilters {
  clientId?: string;
  regionId?: string;
  status?: string;
}

@Injectable()
export class OutletsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  findAll(user: AuthenticatedUser, filters: OutletFilters) {
    const scopeWhere = buildScopeWhere(user, 'clients.view', SCOPE_FIELDS);
    return this.prisma.outlet.findMany({
      where: {
        client: { organizationId: user.organizationId },
        ...scopeWhere,
        ...(filters.clientId ? { clientId: filters.clientId } : {}),
        ...(filters.regionId ? { regionId: filters.regionId } : {}),
        ...(filters.status ? { status: filters.status as never } : {}),
      },
      include: WITH_RELATIONS,
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(user: AuthenticatedUser, id: string, actionPermission?: string) {
    const scopeWhere = buildActionScopeWhere(user, 'clients.view', actionPermission, SCOPE_FIELDS);
    const outlet = await this.prisma.outlet.findFirst({
      where: { id, client: { organizationId: user.organizationId }, ...scopeWhere },
      include: WITH_RELATIONS,
    });
    if (!outlet) throw new NotFoundException('Торговая точка не найдена');
    return outlet;
  }

  /** `actionPermission`: the route requires `clients.edit`; the import reaches here under
   * `clients.create`. */
  async create(user: AuthenticatedUser, dto: CreateOutletDto, actionPermission = 'clients.edit') {
    const client = await this.prisma.client.findFirst({
      where: { id: dto.clientId, organizationId: user.organizationId },
    });
    if (!client) throw new BadRequestException('Клиент не найден');

    // An outlet has its own manager and region (§14), so §10 is decided on those.
    assertCreatableInScope(
      user,
      actionPermission,
      { ownerId: dto.assignedManagerId ?? user.id, regionId: dto.regionId },
      'заводить торговые точки',
    );

    const outlet = await this.prisma.outlet.create({
      data: {
        clientId: dto.clientId,
        legalEntityId: dto.legalEntityId,
        regionId: dto.regionId,
        name: dto.name,
        assignedManagerId: dto.assignedManagerId ?? user.id,
        address: dto.address,
        latitude: dto.latitude,
        longitude: dto.longitude,
        contactPerson: dto.contactPerson,
        phone: dto.phone,
        telegram: dto.telegram,
        deliveryAddress: dto.deliveryAddress,
        comment: dto.comment,
      },
      include: WITH_RELATIONS,
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'CREATE',
      resource: 'Outlet',
      resourceId: outlet.id,
      after: outlet,
    });

    return outlet;
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateOutletDto) {
    const before = await this.findOne(user, id, 'clients.edit');
    const outlet = await this.prisma.outlet.update({
      where: { id },
      data: dto,
      include: WITH_RELATIONS,
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'UPDATE',
      resource: 'Outlet',
      resourceId: outlet.id,
      before,
      after: outlet,
    });

    return outlet;
  }
}
