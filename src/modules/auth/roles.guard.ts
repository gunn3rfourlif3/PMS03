import { CanActivate, ExecutionContext, ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ROLES_KEY } from './roles.decorator';
import { Role } from '@modules/identity/membership.entity';
import { areaForPath, effectivePermissions } from '@modules/staff/permissions';

/**
 * Roles first, then — for a property manager — their privileges.
 *
 * The role check reads the token, as it always has. A manager is then checked
 * LIVE against their membership: removed (or never active) → refused on this
 * request, not when the token expires; the route's area switched off by the
 * owner → refused. Owners and platform admins skip the second step: an owner
 * holds every area by definition. The area map is in staff/permissions.ts.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Optional() @InjectDataSource() private readonly ds?: DataSource,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;
    const req = context.switchToHttp().getRequest();
    const user = req.user;
    const roles: string[] = user?.roles ?? [];
    if (!required.some((r) => roles.includes(r))) return false;

    // Only a manager's access is narrowed; and only when the route is one a
    // manager reaches as a manager (not, say, a tenant route they also hold).
    const managerOnly =
      roles.includes('property_manager') &&
      !roles.includes('vendor_owner') &&
      !roles.includes('platform_admin') &&
      required.includes('property_manager');
    if (!managerOnly || !this.ds || !user?.userId || !user?.vendorId) return true;

    const rows: Array<{ role: string; status: string; scope: unknown }> = await this.ds.query(
      'SELECT role, status, scope FROM staff_access($1, $2)',
      [user.userId, user.vendorId],
    );
    const m = rows.find((r) => r.role === 'property_manager');
    if (!m || m.status !== 'active') {
      throw new ForbiddenException('Your access to this agency has been removed. Ask the agency owner.');
    }
    const area = areaForPath(String(req.originalUrl ?? req.url ?? ''));
    if (area && !effectivePermissions(m.scope).includes(area)) {
      throw new ForbiddenException(`You do not have access to ${area}. Ask the agency owner.`);
    }
    return true;
  }
}
