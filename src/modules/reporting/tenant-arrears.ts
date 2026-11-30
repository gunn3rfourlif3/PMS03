/**
 * Arrears by tenant: what each tenant owes, split by how long it has been
 * owing. Pure (no database) so the bucketing and the reconciliation are tested
 * directly — tenant-arrears.spec.ts.
 *
 * Two ways to age a debt, because agencies and their accountants differ:
 *   'due'   — days past the due date: Not yet due · 1–30 · 31–60 · 61–90 · 91–120 · 120+.
 *             What the dashboard uses; rent due on the 7th is "1–30" on the 8th.
 *   'month' — by the month the charge is for, as Sage/Pastel age debtors:
 *             Current · 30 · 60 · 90 · 120 · 150+. This month's rent is Current,
 *             last month's is 30, whatever day it is.
 * Six buckets either way, so the screen and the export have one shape.
 *
 * Unallocated money (a tenant who paid more than they were invoiced) is a
 * CREDIT beside the buckets, not taken out of them: the buckets are what is
 * owing on invoices, the balance is what the tenant owes net. A deposit is the
 * tenant's money held in trust until the lease ends, so it is shown and never
 * subtracted.
 */
export type ArrearsBasis = 'due' | 'month';
export const BUCKET_COUNT = 6;

export interface OwingInvoice {
  id: string;
  number: string | null;
  kind: string;
  period: string;   // YYYY-MM the charge is for
  dueDate: string;  // YYYY-MM-DD
  leaseId: string;
  tenantId: string | null;
  outstanding: number;
  firstLine?: string | null;
}

export interface LeaseInfo {
  leaseId: string;
  tenantId: string | null;
  status: string;
  unitLabel: string;
  propertyId: string;
  propertyName: string;
  ownerId: string | null;
  ownerName: string | null;
  tenantName: string | null;
  tenantEmail: string | null;
  tenantPhone: string | null;
  deposit: number;
}

export interface TenantArrearsRow {
  key: string;
  tenantId: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  leases: Array<{ leaseId: string; unitLabel: string; propertyId: string; propertyName: string; ownerId: string | null; ownerName: string | null; status: string }>;
  former: boolean;
  buckets: number[];
  total: number;
  credit: number;
  balance: number;
  deposit: number;
  lastPayment: { date: string; amount: number } | null;
  lastReminderAt: string | null;
  invoices: Array<{ id: string; number: string | null; kind: string; period: string; dueDate: string; outstanding: number; bucket: number; firstLine?: string | null }>;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const dayNo = (iso: string) => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86400000);
const monthNo = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;

/** Which of the six buckets a charge falls in, as at `asAt` (YYYY-MM-DD). */
export function bucketFor(basis: ArrearsBasis, asAt: string, dueDate: string, period: string): number {
  if (basis === 'month') {
    const months = monthNo(asAt) - monthNo(/^\d{4}-\d{2}/.test(period) ? period : dueDate);
    return Math.max(0, Math.min(5, months));
  }
  const days = dayNo(asAt) - dayNo(dueDate);
  if (days <= 0) return 0;
  if (days <= 30) return 1;
  if (days <= 60) return 2;
  if (days <= 90) return 3;
  if (days <= 120) return 4;
  return 5;
}

/** The tenant a lease's debt belongs to: their login, or the lease itself when no tenant is linked. */
export const tenantKey = (tenantId: string | null | undefined, leaseId: string) => (tenantId ? tenantId : `lease:${leaseId}`);

export function buildTenantArrears(input: {
  basis: ArrearsBasis;
  asAt: string;
  invoices: OwingInvoice[];
  leases: LeaseInfo[];
  credits: Map<string, number>;          // tenantId → unallocated amount
  lastPayments: Map<string, { date: string; amount: number }>;
  lastReminders: Map<string, string>;    // tenantId → ISO
}): { rows: TenantArrearsRow[]; totals: { buckets: number[]; total: number; credit: number; balance: number; deposit: number } } {
  const leaseById = new Map(input.leases.map((l) => [l.leaseId, l]));
  const rows = new Map<string, TenantArrearsRow>();

  const rowFor = (key: string, tenantId: string | null, lease: LeaseInfo | undefined): TenantArrearsRow => {
    let r = rows.get(key);
    if (!r) {
      r = {
        key, tenantId, name: lease?.tenantName ?? null, email: lease?.tenantEmail ?? null, phone: lease?.tenantPhone ?? null,
        leases: [], former: false, buckets: Array(BUCKET_COUNT).fill(0), total: 0, credit: 0, balance: 0, deposit: 0,
        lastPayment: tenantId ? input.lastPayments.get(tenantId) ?? null : null,
        lastReminderAt: tenantId ? input.lastReminders.get(tenantId) ?? null : null,
        invoices: [],
      };
      rows.set(key, r);
    }
    if (lease && !r.leases.some((x) => x.leaseId === lease.leaseId)) {
      r.leases.push({ leaseId: lease.leaseId, unitLabel: lease.unitLabel, propertyId: lease.propertyId, propertyName: lease.propertyName, ownerId: lease.ownerId, ownerName: lease.ownerName, status: lease.status });
      r.deposit = round2(r.deposit + (lease.deposit || 0));
      if (!r.name && lease.tenantName) r.name = lease.tenantName;
    }
    return r;
  };

  for (const inv of input.invoices) {
    if (!(inv.outstanding > 0.004)) continue;
    const lease = leaseById.get(inv.leaseId);
    const tenantId = inv.tenantId ?? lease?.tenantId ?? null;
    const r = rowFor(tenantKey(tenantId, inv.leaseId), tenantId, lease);
    const b = bucketFor(input.basis, input.asAt, inv.dueDate, inv.period);
    r.buckets[b] = round2(r.buckets[b] + inv.outstanding);
    r.total = round2(r.total + inv.outstanding);
    r.invoices.push({ id: inv.id, number: inv.number, kind: inv.kind, period: inv.period, dueDate: inv.dueDate, outstanding: round2(inv.outstanding), bucket: b, firstLine: inv.firstLine });
  }

  // Tenants who owe nothing on invoices but hold a credit still appear: the
  // agency is holding their money.
  for (const [tenantId, credit] of input.credits) {
    if (!(credit > 0.004)) continue;
    const lease = input.leases.find((l) => l.tenantId === tenantId);
    const r = rowFor(tenantId, tenantId, lease);
    r.credit = round2(credit);
  }

  const out = [...rows.values()].map((r) => {
    r.balance = round2(r.total - r.credit);
    // Former tenant: none of their leases is still running.
    r.former = r.leases.length > 0 && r.leases.every((l) => l.status !== 'active');
    r.invoices.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    return r;
  }).sort((a, b) => b.balance - a.balance);

  const totals = out.reduce((t, r) => {
    r.buckets.forEach((v, i) => { t.buckets[i] = round2(t.buckets[i] + v); });
    t.total = round2(t.total + r.total);
    t.credit = round2(t.credit + r.credit);
    t.balance = round2(t.balance + r.balance);
    t.deposit = round2(t.deposit + r.deposit);
    return t;
  }, { buckets: Array(BUCKET_COUNT).fill(0) as number[], total: 0, credit: 0, balance: 0, deposit: 0 });

  return { rows: out, totals };
}
