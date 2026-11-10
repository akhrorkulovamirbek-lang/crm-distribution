import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { CreateWarehouseDto } from './dto/create-warehouse.dto.js';
import { UpdateWarehouseDto } from './dto/update-warehouse.dto.js';

@Injectable()
export class WarehousesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  findAll(user: AuthenticatedUser) {
    return this.prisma.warehouse.findMany({
      where: { organizationId: user.organizationId },
      include: { region: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(user: AuthenticatedUser, id: string) {
    const warehouse = await this.prisma.warehouse.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { region: { select: { id: true, name: true } } },
    });
    if (!warehouse) throw new NotFoundException('Склад не найден');
    return warehouse;
  }

  async create(user: AuthenticatedUser, dto: CreateWarehouseDto) {
    const warehouse = await this.prisma.warehouse.create({
      data: {
        organizationId: user.organizationId,
        name: dto.name,
        regionId: dto.regionId,
        address: dto.address,
        comment: dto.comment,
      },
      include: { region: { select: { id: true, name: true } } },
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'CREATE',
      resource: 'Warehouse',
      resourceId: warehouse.id,
      after: warehouse,
    });

    return warehouse;
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateWarehouseDto) {
    const before = await this.findOne(user, id);
    const warehouse = await this.prisma.warehouse.update({
      where: { id },
      data: dto,
      include: { region: { select: { id: true, name: true } } },
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'UPDATE',
      resource: 'Warehouse',
      resourceId: warehouse.id,
      before,
      after: warehouse,
    });

    return warehouse;
  }
}
