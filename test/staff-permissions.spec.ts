import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ALWAYS, AREA_BY_ROUTE, AREAS, areaForPath, cleanPermissions, effectivePermissions, staffLimitFrom } from '../src/modules/staff/permissions';
import { RolesGuard } from '../src/modules/auth/roles.guard';

describe('which area a route belongs to', () => {
  it.each([
    ['/api/leasing?limit=50', 'leases'],
    ['/api/lease-agreements/for-lease/x', 'leases'],
    ['/api/payments/invoices/1/record', 'payments'],
    ['/api/statements/import', 'payments'],
    ['/api/owners/1/statements', 'owners'],
    ['/api/billing/run', 'billing'],
    ['/api/reporting/income/2026-11', 'reports'],
    ['/api/settings/vat', 'settings'],
    ['/api/utilities/readings', 'utilities'],
  ])('%s → %s', (path, area) => expect(areaForPath(path)).toBe(area));

  it.each(['/api/reporting/rent-roll', '/api/reporting/collection/2026-11', '/api/reporting/portfolio-state', '/api/messages', '/api/staff/me'])(
    '%s is open to every active staff member (the dashboard and their own things)',
    (path) => expect(areaForPath(path)).toBeNull(),
  );
});

describe('what a membership grants', () => {
  it('a membership nobody has edited keeps every area (no change on upgrade)', () => {
    expect(effectivePermissions({})).toEqual([...AREAS]);
    expect(effectivePermissions(null)).toEqual([...AREAS]);
  });
  it('an edited one grants exactly its list; an empty list grants nothing', () => {
    expect(effectivePermissions({ permissions: ['payments', 'leases'] })).toEqual(['leases', 'payments']);
    expect(effectivePermissions({ permissions: [] })).toEqual([]);
  });
  it('unknown areas are dropped, duplicates collapse', () => {
    expect(cleanPermissions(['leases', 'leases', 'root', 'billing'])).toEqual(['leases', 'billing']);
    expect(cleanPermissions('leases')).toEqual([]);
  });
  it('the user limit: the agency setting, else the default of 5', () => {
    expect(staffLimitFrom({ staff: { limit: 8 } })).toBe(8);
    expect(staffLimitFrom({ staff: { limit: 0 } })).toBe(0);
    expect(staffLimitFrom({})).toBe(5);
    expect(staffLimitFrom({ staff: { limit: 'lots' } })).toBe(5);
  });
});

/**
 * Every controller a property manager can reach must be classified. Adding a
 * new back-office area without deciding which switch governs it fails here,
 * rather than silently being open to every manager.
 */
describe('every staff route is classified', () => {
  const files: string[] = [];
  const walk = (d: string) => readdirSync(d).forEach((f) => {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith('.controller.ts')) files.push(p);
  });
  walk(join(__dirname, '..', 'src', 'modules'));

  const staffControllers = files.flatMap((f) => {
    const src = readFileSync(f, 'utf8');
    if (!/@Roles\([^)]*'property_manager'/.test(src)) return [];
    return [...src.matchAll(/@Controller\('([^']*)'\)/g)].map((m) => ({ file: f, base: m[1], src }));
  });

  it('finds the controllers', () => expect(staffControllers.length).toBeGreaterThan(15));

  it.each(staffControllers.map((c) => [c.base, c]))('%s', (_base, c: any) => {
    const routes = [...c.src.matchAll(/@(Get|Post|Put|Patch|Delete)\((?:'([^']*)')?\)/g)].map((m: RegExpMatchArray) => `${c.base}/${m[2] ?? ''}`.replace(/\/$/, ''));
    for (const r of routes.length ? routes : [c.base]) {
      const [one, two] = [r.split('/')[0], r.split('/').slice(0, 2).join('/')];
      const classified = ALWAYS.includes(one) || ALWAYS.includes(two) || AREA_BY_ROUTE[one] !== undefined || AREA_BY_ROUTE[two] !== undefined || r.endsWith('/health') || r === `${c.base}/health`;
      if (!classified) throw new Error(`${r} (${c.file}) is not in AREA_BY_ROUTE or ALWAYS in src/modules/staff/permissions.ts`);
    }
  });
});

describe('RolesGuard narrows a manager to their areas', () => {
  const ctx = (roles: string[], url: string) => ({
    getHandler: () => null, getClass: () => null,
    switchToHttp: () => ({ getRequest: () => ({ user: { userId: 'u', vendorId: 'v', roles }, originalUrl: url }) }),
  }) as any;
  const reflector = { getAllAndOverride: () => ['vendor_owner', 'property_manager'] } as unknown as Reflector;
  const guard = (rows: unknown[]) => new RolesGuard(reflector, { query: jest.fn().mockResolvedValue(rows) } as any);

  it('the owner passes without a lookup', async () => {
    const g = new RolesGuard(reflector, { query: jest.fn(() => { throw new Error('should not query'); }) } as any);
    await expect(g.canActivate(ctx(['vendor_owner'], '/api/billing/run'))).resolves.toBe(true);
  });
  it('a manager with the area passes', async () => {
    await expect(guard([{ role: 'property_manager', status: 'active', scope: { permissions: ['billing'] } }]).canActivate(ctx(['property_manager'], '/api/billing/run'))).resolves.toBe(true);
  });
  it('a manager without the area is refused', async () => {
    await expect(guard([{ role: 'property_manager', status: 'active', scope: { permissions: ['leases'] } }]).canActivate(ctx(['property_manager'], '/api/billing/run'))).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('a removed manager is refused everywhere, even on the dashboard', async () => {
    await expect(guard([{ role: 'property_manager', status: 'revoked', scope: {} }]).canActivate(ctx(['property_manager'], '/api/reporting/rent-roll'))).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('a manager nobody has edited keeps every area', async () => {
    await expect(guard([{ role: 'property_manager', status: 'active', scope: {} }]).canActivate(ctx(['property_manager'], '/api/owners'))).resolves.toBe(true);
  });
});
