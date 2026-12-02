/**
 * Staff privileges: one switch per area of the back office.
 *
 * The agency OWNER is the admin: always every area, and the only one who
 * manages staff. A property manager has the areas the owner switched on,
 * stored on their membership (`memberships.scope.permissions`). A membership
 * that has never been edited has no list and keeps every area — the access
 * every manager had before privileges existed — so turning this on changes
 * nothing for anyone until an owner decides otherwise.
 *
 * Enforced in the API (RolesGuard), not just by hiding menu items: the route
 * decides the area, so a manager without Payments gets a 403 from every
 * payments endpoint whatever the browser sends.
 */

export const AREAS = ['leases', 'properties', 'payments', 'owners', 'billing', 'reports', 'utilities', 'settings'] as const;
export type Area = (typeof AREAS)[number];

/**
 * Route → area, by the path after /api. Two-segment keys are checked before
 * one-segment ones, so `reporting/income` can differ from the rest of
 * `reporting`. Every staff controller must appear here or in ALWAYS — a test
 * fails when a new one is added without being classified.
 */
export const AREA_BY_ROUTE: Record<string, Area> = {
  leasing: 'leases',
  'lease-agreements': 'leases',
  'lease-parsing': 'leases',
  documents: 'leases',
  listings: 'leases',
  agents: 'leases',
  properties: 'properties',
  inspections: 'properties',
  maintenance: 'properties',
  'service-providers': 'properties',
  payments: 'payments',
  'proof-of-payment': 'payments',
  statements: 'payments',
  deposits: 'payments',
  owners: 'owners',
  expenses: 'owners',
  billing: 'billing',
  invoices: 'billing',
  quotes: 'billing',
  receipts: 'billing',
  'credit-notes': 'billing',
  'invoice-items': 'billing',
  'reporting/income': 'reports',
  'reporting/tenant-arrears': 'reports',
  utilities: 'utilities',
  settings: 'settings',
  subscription: 'settings',
  'api-keys': 'settings',
};

/**
 * Open to every active staff member whatever their switches: the dashboard's
 * own data (rent roll, arrears, the month's totals, the portfolio map), their
 * messages and notifications, uploads, and reading their own access.
 */
export const ALWAYS = [
  'reporting/rent-roll', 'reporting/arrears', 'reporting/collection', 'reporting/portfolio-state', 'reporting/licence',
  'messages', 'notifications', 'media', 'staff', 'me',
];

/** The area a request path belongs to, or null when every staff member may use it. */
export function areaForPath(path: string): Area | null {
  const parts = path.split('?')[0].replace(/^\/+/, '').replace(/^api\//, '').split('/').filter(Boolean);
  const two = parts.slice(0, 2).join('/');
  const one = parts[0] ?? '';
  if (ALWAYS.includes(two) || ALWAYS.includes(one)) return null;
  return AREA_BY_ROUTE[two] ?? AREA_BY_ROUTE[one] ?? null;
}

/** The areas a membership grants. No list yet = every area (see header). */
export function effectivePermissions(scope: unknown): Area[] {
  const list = (scope as { permissions?: unknown } | null)?.permissions;
  if (!Array.isArray(list)) return [...AREAS];
  return AREAS.filter((a) => list.includes(a));
}

/** Only known areas, each once — what an owner's request may store. */
export function cleanPermissions(input: unknown): Area[] {
  const list = Array.isArray(input) ? input : [];
  return AREAS.filter((a) => list.includes(a));
}

/** The default seat count for a new agency: STAFF_USER_LIMIT_DEFAULT, else 5. */
export function defaultStaffLimit(): number {
  const n = Number(process.env.STAFF_USER_LIMIT_DEFAULT);
  return Number.isInteger(n) && n >= 0 ? n : 5;
}

/** An agency's limit from vendors.config.staff.limit, else the default. */
export function staffLimitFrom(config: unknown): number {
  const raw = (typeof config === 'string' ? JSON.parse(config) : config) as { staff?: { limit?: unknown } } | null;
  const n = Number(raw?.staff?.limit);
  return Number.isInteger(n) && n >= 0 ? n : defaultStaffLimit();
}
