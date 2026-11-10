import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { CreateRoleDto } from './dto/create-role.dto.js';
import { UpdateRoleDto } from './dto/update-role.dto.js';

const WITH_PERMISSIONS = { permissions: true, _count: { select: { users: true } } } as const;

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  findAll(organizationId: string) {
    return this.prisma.role.findMany({
      where: { organizationId },
      include: WITH_PERMISSIONS,
      orderBy: { createdAt: 'asc' },
    });
  }

  async findOne(organizationId: string, id: string) {
    const role = await this.prisma.role.findFirst({
      where: { id, organizationId },
      include: WITH_PERMISSIONS,
    });
    if (!role) throw new NotFoundException('Роль не найдена');
    return role;
  }

  async create(organizationId: string, actorId: string, dto: CreateRoleDto) {
    const existing = await this.prisma.role.findFirst({ where: { organizationId, name: dto.name } });
    if (existing) throw new ConflictException('Роль с таким названием уже существует');

    const role = await this.prisma.role.create({
      data: {
        organizationId,
        name: dto.name,
        permissions: {
          create: dto.permissions.map((p) => ({ permissionCode: p.code, scope: p.scope ?? 'COMPANY' })),
        },
      },
      include: WITH_PERMISSIONS,
    });

    await this.audit.record({
      organizationId,
      userId: actorId,
      action: 'CREATE',
      resource: 'Role',
      resourceId: role.id,
      after: role,
    });

    return role;
  }

  async update(organizationId: string, actorId: string, id: string, dto: UpdateRoleDto) {
    const before = await this.findOne(organizationId, id);

    if (dto.name && dto.name !== before.name) {
      const taken = await this.prisma.role.findFirst({ where: { organizationId, name: dto.name, id: { not: id } } });
      if (taken) throw new ConflictException('Роль с таким названием уже существует');
    }

    // Editing the role you hold yourself: taking away the right to manage roles would lock the
    // organization out of this screen for good (nobody left who can give it back).
    if (dto.permissions && !dto.permissions.some((p) => p.code === 'system.roles')) {
      const actor = await this.prisma.user.findUnique({ where: { id: actorId }, select: { roleId: true } });
      if (actor?.roleId === id) {
        throw new BadRequestException('Нельзя убрать право «Роли» у собственной роли — вы потеряете доступ к этому экрану');
      }
    }

    const role = await this.prisma.$transaction(async (tx) => {
      if (dto.permissions) {
        await tx.rolePermission.deleteMany({ where: { roleId: id } });
      }
      return tx.role.update({
        where: { id },
        data: {
          ...(dto.name ? { name: dto.name } : {}),
          ...(dto.permissions
            ? {
                permissions: {
                  create: dto.permissions.map((p) => ({ permissionCode: p.code, scope: p.scope ?? 'COMPANY' })),
                },
              }
            : {}),
        },
        include: WITH_PERMISSIONS,
      });
    });

    await this.audit.record({
      organizationId,
      userId: actorId,
      action: 'UPDATE',
      resource: 'Role',
      resourceId: role.id,
      before,
      after: role,
    });

    return role;
  }
}
