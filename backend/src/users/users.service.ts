import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';

const SAFE_SELECT = {
  id: true,
  organizationId: true,
  fullName: true,
  login: true,
  phone: true,
  regionId: true,
  roleId: true,
  role: { select: { id: true, name: true } },
  region: { select: { id: true, name: true } },
  status: true,
  telegramId: true,
  createdAt: true,
  lastLoginAt: true,
} as const;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  findAll(organizationId: string) {
    return this.prisma.user.findMany({
      where: { organizationId },
      select: SAFE_SELECT,
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(organizationId: string, id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, organizationId },
      select: SAFE_SELECT,
    });
    if (!user) throw new NotFoundException('Пользователь не найден');
    return user;
  }

  async create(organizationId: string, actorId: string, dto: CreateUserDto) {
    const existing = await this.prisma.user.findFirst({
      where: { organizationId, login: dto.login },
    });
    if (existing) throw new ConflictException('Логин уже используется');
    await this.assertRoleAndRegionBelong(organizationId, dto.roleId, dto.regionId);

    const passwordHash = await bcrypt.hash(dto.password, 12);
    const user = await this.prisma.user.create({
      data: {
        organizationId,
        fullName: dto.fullName,
        login: dto.login,
        phone: dto.phone,
        regionId: dto.regionId,
        roleId: dto.roleId,
        telegramId: dto.telegramId,
        passwordHash,
      },
      select: SAFE_SELECT,
    });

    await this.audit.record({
      organizationId,
      userId: actorId,
      action: 'CREATE',
      resource: 'User',
      resourceId: user.id,
      after: user,
    });

    return user;
  }

  async update(organizationId: string, actorId: string, id: string, dto: UpdateUserDto) {
    const before = await this.findOne(organizationId, id);
    await this.assertRoleAndRegionBelong(organizationId, dto.roleId, dto.regionId);

    // An administrator who blocks themselves or drops their own role has no way back in.
    if (id === actorId) {
      if (dto.status !== undefined && dto.status !== before.status) {
        throw new BadRequestException('Нельзя изменить собственный статус');
      }
      if (dto.roleId !== undefined && dto.roleId !== before.roleId) {
        throw new BadRequestException('Нельзя изменить собственную роль');
      }
    }

    const { password, ...fields } = dto;
    const user = await this.prisma.user.update({
      where: { id },
      data: { ...fields, ...(password ? { passwordHash: await bcrypt.hash(password, 12) } : {}) },
      select: SAFE_SELECT,
    });

    // A blocked user, or one whose password was just replaced, must not keep working on an old
    // session: access tokens die with the status check on every request (JwtStrategy), and this
    // stops the refresh token from minting new ones.
    if (password || (dto.status !== undefined && dto.status !== 'ACTIVE')) {
      await this.prisma.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    }

    await this.audit.record({
      organizationId,
      userId: actorId,
      action: 'UPDATE',
      resource: 'User',
      resourceId: user.id,
      before,
      // the audit trail records *that* the password was changed, never the password or its hash
      after: password ? { ...user, passwordChanged: true } : user,
    });

    return user;
  }

  /** A role or region id from another organization must not be attachable to a user here —
   * with a foreign role that would be a cross-tenant privilege grant. */
  private async assertRoleAndRegionBelong(organizationId: string, roleId?: string | null, regionId?: string | null) {
    if (roleId) {
      const role = await this.prisma.role.findFirst({ where: { id: roleId, organizationId } });
      if (!role) throw new BadRequestException('Роль не найдена');
    }
    if (regionId) {
      const region = await this.prisma.region.findFirst({ where: { id: regionId, organizationId } });
      if (!region) throw new BadRequestException('Регион не найден');
    }
  }
}
