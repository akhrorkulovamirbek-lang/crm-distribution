import { ForbiddenException } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';

/** Clients, orders and outlets all carry the same two fields that §10 scope is decided by. */
export const OWNER_REGION_FIELDS = { ownerField: 'assignedManagerId', regionField: 'regionId' } as const;

/** A filter no row can satisfy. */
const MATCH_NOTHING = { id: '__no_access__' } as const;

/**
 * Builds a Prisma `where` fragment that enforces the §10 access scope granted for
 * `permissionCode` on the current user's role. Reusable across any scopable resource —
 * callers just say which fields hold the "owner" (e.g. assignedManagerId) and the region.
 *
 * Fails closed: a permission the user does not hold at all matches nothing, so a code path that
 * forgot its route guard cannot quietly return the whole company. Likewise OWN/REGION with no
 * user.id / user.regionId match nothing rather than granting broader access than intended.
 *
 * BUSINESS_UNIT currently behaves like COMPANY: business units aren't modeled yet
 * (спецификация §7 explicitly allows deferring them), so there is nothing to filter by.
 */
export function buildScopeWhere(
  user: AuthenticatedUser,
  permissionCode: string,
  fields: { ownerField: string; regionField: string },
): Record<string, unknown> {
  const scope = user.permissionScopes[permissionCode];

  switch (scope) {
    case 'OWN':
      return { [fields.ownerField]: user.id };
    case 'REGION':
      return user.regionId ? { [fields.regionField]: user.regionId } : MATCH_NOTHING;
    case 'BUSINESS_UNIT':
    case 'COMPANY':
      return {};
    default:
      return MATCH_NOTHING;
  }
}

/**
 * The scope for *acting* on a record: it must be visible (`viewPermission`) **and** inside the
 * scope of the action itself. Without the second half, "Подтверждение: только свои" next to
 * "Просмотр: вся компания" would let the user confirm anybody's order.
 */
export function buildActionScopeWhere(
  user: AuthenticatedUser,
  viewPermission: string,
  actionPermission: string | undefined,
  fields: { ownerField: string; regionField: string },
): Record<string, unknown> {
  const view = buildScopeWhere(user, viewPermission, fields);
  if (!actionPermission || actionPermission === viewPermission) return view;
  return { AND: [view, buildScopeWhere(user, actionPermission, fields)] };
}

/**
 * For *creating* a record: would it land inside the user's own scope for `permissionCode`?
 * (There is no existing row to filter, so the new row's owner and region are checked directly.)
 */
export function assertCreatableInScope(
  user: AuthenticatedUser,
  permissionCode: string,
  target: { ownerId: string; regionId: string | null },
  what: string,
): void {
  const scope = user.permissionScopes[permissionCode];
  if (scope === 'OWN' && target.ownerId !== user.id) {
    throw new ForbiddenException(`Ваши права позволяют ${what} только на себя`);
  }
  if (scope === 'REGION' && (!user.regionId || target.regionId !== user.regionId)) {
    throw new ForbiddenException(`Ваши права позволяют ${what} только в своём регионе`);
  }
}
