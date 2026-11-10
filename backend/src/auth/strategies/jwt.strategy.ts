import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../prisma/prisma.service.js';
import { requireEnv } from '../../common/env.js';
import type { PermissionScope } from '../../generated/prisma/enums.js';

export interface JwtAccessPayload {
  sub: string;
  organizationId: string;
}

export interface AuthenticatedUser {
  id: string;
  organizationId: string;
  fullName: string;
  login: string;
  regionId: string | null;
  roleId: string | null;
  /** permission code -> granted §10 scope */
  permissionScopes: Record<string, PermissionScope>;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: requireEnv('JWT_ACCESS_SECRET'),
    });
  }

  async validate(payload: JwtAccessPayload): Promise<AuthenticatedUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { role: { include: { permissions: true } } },
    });
    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException('User is inactive or does not exist');
    }

    const permissionScopes: Record<string, PermissionScope> = {};
    for (const p of user.role?.permissions ?? []) {
      permissionScopes[p.permissionCode] = p.scope;
    }

    return {
      id: user.id,
      organizationId: user.organizationId,
      fullName: user.fullName,
      login: user.login,
      regionId: user.regionId,
      roleId: user.roleId,
      permissionScopes,
    };
  }
}
