import { bucketFor, buildTenantArrears, LeaseInfo, OwingInvoice } from '../src/modules/reporting/tenant-arrears';

const lease = (id: string, tenantId: string | null, extra: Partial<LeaseInfo> = {}): LeaseInfo => ({
  leaseId: id, tenantId, status: 'active', unitLabel: `Unit ${id}`, propertyId: 'p1', propertyName: 'Heights',
  ownerId: 'o1', ownerName: 'Owner', tenantName: tenantId ? `Tenant ${tenantId}` : null, tenantEmail: null, tenantPhone: null,
  deposit: 0, ...extra,
});
const inv = (id: string, leaseId: string, dueDate: string, outstanding: number, tenantId: string | null = null): OwingInvoice => ({
  id, number: `MM-2026-${id}`, kind: 'monthly', period: dueDate.slice(0, 7), dueDate, leaseId, tenantId, outstanding,
});
const none = { credits: new Map(), lastPayments: new Map(), lastReminders: new Map() };

describe('arrears buckets', () => {
  it('by days past due: not yet due, 1–30, 31–60, then everything older', () => {
    const at = '2026-11-30';
    expect(bucketFor('due', at, '2026-12-07', '2026-12')).toBe(0);
    expect(bucketFor('due', at, '2026-11-30', '2026-11')).toBe(0); // due today is not late
    expect(bucketFor('due', at, '2026-11-29', '2026-11')).toBe(1);
    expect(bucketFor('due', at, '2026-10-31', '2026-10')).toBe(1); // 30 days
    expect(bucketFor('due', at, '2026-10-30', '2026-10')).toBe(2); // 31 days
    expect(bucketFor('due', at, '2026-10-01', '2026-10')).toBe(2); // 60 days
    expect(bucketFor('due', at, '2026-09-30', '2026-09')).toBe(3); // 61 days
    expect(bucketFor('due', at, '2026-01-07', '2026-01')).toBe(3);
  });

  it('by invoice month: this month is Current whatever the day; 90+ takes the rest', () => {
    expect(bucketFor('month', '2026-11-02', '2026-11-07', '2026-11')).toBe(0);
    expect(bucketFor('month', '2026-11-30', '2026-10-07', '2026-10')).toBe(1);
    expect(bucketFor('month', '2026-11-30', '2026-08-07', '2026-08')).toBe(3);
    expect(bucketFor('month', '2026-11-30', '2026-01-07', '2026-01')).toBe(3);
    expect(bucketFor('month', '2027-01-05', '2026-12-07', '2026-12')).toBe(1); // across the year
  });
});

describe('arrears by tenant', () => {
  it('groups a tenant\'s leases, reconciles buckets to the total, and sorts worst first', () => {
    const r = buildTenantArrears({
      basis: 'due', asAt: '2026-11-30',
      invoices: [inv('1', 'L1', '2026-11-07', 1000, 'T1'), inv('2', 'L1', '2026-09-07', 1000, 'T1'), inv('3', 'L2', '2026-11-07', 500, 'T1'), inv('4', 'L3', '2026-11-07', 9000, 'T2')],
      leases: [lease('L1', 'T1'), lease('L2', 'T1'), lease('L3', 'T2')],
      ...none,
    });
    expect(r.rows.map((x) => x.key)).toEqual(['T2', 'T1']);
    const t1 = r.rows[1];
    expect(t1.leases).toHaveLength(2);
    expect(t1.total).toBe(2500);
    expect(t1.buckets.reduce((a, b) => a + b, 0)).toBe(t1.total);
    expect(r.totals.total).toBe(11500);
    expect(r.totals.buckets.reduce((a, b) => a + b, 0)).toBe(11500);
  });

  it('shows a credit beside the buckets and a tenant who only holds a credit', () => {
    const r = buildTenantArrears({
      basis: 'due', asAt: '2026-11-30',
      invoices: [inv('1', 'L1', '2026-10-07', 1000, 'T1')],
      leases: [lease('L1', 'T1'), lease('L9', 'T9')],
      credits: new Map([['T1', 200], ['T9', 50]]), lastPayments: new Map(), lastReminders: new Map(),
    });
    const t1 = r.rows.find((x) => x.key === 'T1')!;
    expect(t1.total).toBe(1000);
    expect(t1.credit).toBe(200);
    expect(t1.balance).toBe(800);
    const t9 = r.rows.find((x) => x.key === 'T9')!;
    expect(t9.balance).toBe(-50);
  });

  it('never subtracts the deposit, and flags former tenants', () => {
    const r = buildTenantArrears({
      basis: 'due', asAt: '2026-11-30',
      invoices: [inv('1', 'L1', '2026-08-07', 3000, 'T1')],
      leases: [lease('L1', 'T1', { status: 'ended', deposit: 8000 })],
      ...none,
    });
    expect(r.rows[0].deposit).toBe(8000);
    expect(r.rows[0].balance).toBe(3000);
    expect(r.rows[0].former).toBe(true);
  });

  it('keeps a lease with no tenant login as its own row', () => {
    const r = buildTenantArrears({
      basis: 'due', asAt: '2026-11-30',
      invoices: [inv('1', 'L1', '2026-11-07', 100)],
      leases: [lease('L1', null)],
      ...none,
    });
    expect(r.rows[0].key).toBe('lease:L1');
  });
});
