import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSION_KEY } from './require-permission.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';

/// Checks the required permission *code* only (existence, not §10 scope). Scope-aware
/// filtering of query results is the data module's own job — see permission-scope.helper.ts.
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredCode = this.reflector.getAllAndOverride<string | undefined>(PERMISSION_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredCode) return true;

    const request = context.switchToHttp().getRequest();
    const user: AuthenticatedUser | undefined = request.user;

    if (!user || !(requiredCode in user.permissionScopes)) {
      throw new ForbiddenException(`Недостаточно прав: требуется "${requiredCode}"`);
    }
    return true;
  }
}
