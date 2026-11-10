import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService, type JwtSignOptions } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { createHash, randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { LoginDto } from './dto/login.dto.js';
import { requireEnv } from '../common/env.js';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function parseExpiresInToMs(expiresIn: string): number {
  const match = /^(\d+)([smhd])$/.exec(expiresIn);
  if (!match) throw new Error(`Invalid duration format: ${expiresIn}`);
  const value = Number(match[1]);
  const unitMs = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2]]!;
  return value * unitMs;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  async login(dto: LoginDto, organizationId?: string) {
    const user = await this.prisma.user.findFirst({
      where: organizationId
        ? { login: dto.login, organizationId }
        : { login: dto.login },
    });

    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException('Неверный логин или пароль');
    }

    const passwordMatches = await bcrypt.compare(dto.password, user.passwordHash);
    if (!passwordMatches) {
      throw new UnauthorizedException('Неверный логин или пароль');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const tokens = await this.issueTokenPair(user.id, user.organizationId);
    return {
      ...tokens,
      user: {
        id: user.id,
        organizationId: user.organizationId,
        fullName: user.fullName,
        login: user.login,
      },
    };
  }

  async refresh(refreshToken: string): Promise<TokenPair> {
    let payload: { sub: string; organizationId: string };
    try {
      payload = await this.jwtService.verifyAsync(refreshToken, {
        secret: requireEnv('JWT_REFRESH_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Невалидный refresh token');
    }

    const tokenHash = hashToken(refreshToken);
    const stored = await this.prisma.refreshToken.findFirst({
      where: { userId: payload.sub, tokenHash, revokedAt: null },
    });

    if (!stored || stored.expiresAt < new Date()) {
      throw new UnauthorizedException('Refresh token истёк или отозван');
    }

    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });

    return this.issueTokenPair(payload.sub, payload.organizationId);
  }

  async logout(refreshToken: string): Promise<void> {
    const tokenHash = hashToken(refreshToken);
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        organizationId: true,
        fullName: true,
        login: true,
        phone: true,
        regionId: true,
        roleId: true,
        status: true,
        telegramId: true,
        createdAt: true,
        lastLoginAt: true,
        role: { select: { id: true, name: true, permissions: { select: { permissionCode: true, scope: true } } } },
      },
    });
    if (!user) throw new UnauthorizedException();
    return user;
  }

  private async issueTokenPair(userId: string, organizationId: string): Promise<TokenPair> {
    const payload = { sub: userId, organizationId };

    const accessExpiresIn = process.env.JWT_ACCESS_EXPIRES_IN ?? '15m';
    const refreshExpiresIn = process.env.JWT_REFRESH_EXPIRES_IN ?? '30d';

    const accessToken = await this.jwtService.signAsync(payload, {
      secret: requireEnv('JWT_ACCESS_SECRET'),
      expiresIn: accessExpiresIn as JwtSignOptions['expiresIn'],
    });

    const refreshToken = await this.jwtService.signAsync(
      { ...payload, jti: randomUUID() },
      {
        secret: requireEnv('JWT_REFRESH_SECRET'),
        expiresIn: refreshExpiresIn as JwtSignOptions['expiresIn'],
      },
    );

    const expiresInMs = parseExpiresInToMs(refreshExpiresIn);
    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash: hashToken(refreshToken),
        expiresAt: new Date(Date.now() + expiresInMs),
      },
    });

    return { accessToken, refreshToken };
  }
}
