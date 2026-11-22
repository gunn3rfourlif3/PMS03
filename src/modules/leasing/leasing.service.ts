import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '@common/tenancy/tenant-context.service';
import { IdentityService } from '@modules/identity/identity.service';
import { InvoiceService } from '@modules/billing/invoice.service';
import { prorateFirstMonth } from '@modules/billing/invoice-calc';
import { LeaseAgreementService } from '@modules/lease-agreement/lease-agreement.service';
import { AgentsService } from '@modules/agents/agents.service';
import { Lease, LeaseType } from './lease.entity';

export interface CreateLeaseInput {
  unitId: string;
  tenantId?: string;
  rentAmount: number;
  startDate: string;      // 'YYYY-MM-DD'
  endDate?: string;
  type?: LeaseType;
  billingCycle?: string;
}

export interface AddTenantInput {
  name: string;
  email: string;
  phone?: string;
  unitId: string;
  rentAmount: number;
  startDate: string;      // 'YYYY-MM-DD'
  endDate?: string;
  type?: LeaseType;
  referredByAgentId?: string;   // optional: record a tenant-referral commission
}

@Injectable()
export class LeasingService {
  private readonly log = new Logger('Leasing');

  constructor(
    private readonly tenant: TenantContextService,
    private readonly identity: IdentityService,
    private readonly invoices: InvoiceService,
    private readonly leaseAgreements: LeaseAgreementService,
    private readonly agents: AgentsService,
  ) {}

  ping(): string {
    return 'Leasing module ready';
  }

  /** Active leases with unit label + term, for the renewals view. */
  list(): Promise<unknown[]> {
    return this.tenant.getManager().query(`
      SELECT l.id, u.label AS unit, l.tenant_id, l.rent_amount, l.type, l.status, l.start_date, l.end_date, l.escalation
      FROM leases l JOIN units u ON u.id = l.unit_id
      WHERE l.status = 'active' AND l.deleted_at IS NULL
      ORDER BY u.label;
    `);
  }

  /**
   * The same list, one page at a time, with the total.
   *
   * Separate from `list()` for the same reason units are: `list()` has other
   * callers and changing its shape would break them quietly. Ordered by unit
   * label, as `list()` is, so a page is a stable slice rather than a shuffle.
   */
  async listPaged(opts: { limit?: number; offset?: number; expiringWithin?: number }): Promise<{
    rows: unknown[]; total: number; limit: number; offset: number; rentTotal: number; expiringWithin: number | null;
  }> {
    const limit = Math.min(Math.max(Number(opts?.limit) || 50, 1), 200);
    const offset = Math.max(Number(opts?.offset) || 0, 0);
    // "Ending within N days": the same rule the portfolio map uses for a lease
    // to count as expiring (ends today or within the window, not already past).
    const within = Number.isInteger(opts?.expiringWithin) && opts!.expiringWithin! > 0 && opts!.expiringWithin! <= 366
      ? opts!.expiringWithin! : null;
    const where = `l.status = 'active' AND l.deleted_at IS NULL${within !== null
      ? ` AND l.end_date IS NOT NULL AND l.end_date >= current_date AND l.end_date <= current_date + ${within}` : ''}`;
    const mgr = this.tenant.getManager();
    const rows = await mgr.query(`
      SELECT l.id, u.label AS unit, l.tenant_id, l.rent_amount, l.type, l.status, l.start_date, l.end_date, l.escalation
      FROM leases l JOIN units u ON u.id = l.unit_id
      WHERE ${where}
      ORDER BY ${within !== null ? 'l.end_date, u.label' : 'u.label'}
      LIMIT $1 OFFSET $2;
    `, [limit, offset]);
    // Totals over EVERY matching lease, not the page: the tiles above the list
    // used to add up the 50 rows on screen and call it the agency's rent roll.
    const [{ count, rent }] = await mgr.query(`
      SELECT count(*)::int AS count, COALESCE(SUM(l.rent_amount), 0)::float8 AS rent
      FROM leases l JOIN units u ON u.id = l.unit_id
      WHERE ${where};
    `);
    return { rows, total: Number(count), limit, offset, rentTotal: Number(rent), expiringWithin: within };
  }

  /** Renew a lease: apply an escalation % to rent and extend the term. Keeps a history. */
  async renew(id: string, input: { escalationPct?: number; months?: number; newEndDate?: string }): Promise<Lease> {
    const repo = this.tenant.getRepository(Lease);
    const lease = await repo.findOne({ where: { id } });
    if (!lease) throw new NotFoundException('Lease not found');
    const pct = Number(input.escalationPct ?? 0);
    const oldRent = Number(lease.rentAmount);
    const newRent = Math.round(oldRent * (1 + pct / 100));

    let newEnd = input.newEndDate;
    if (!newEnd && input.months) {
      const base = lease.endDate ? new Date(lease.endDate) : new Date();
      base.setMonth(base.getMonth() + Number(input.months));
      newEnd = base.toISOString().slice(0, 10);
    }
    const history = Array.isArray((lease.escalation as any)?.history) ? (lease.escalation as any).history : [];
    history.push({ at: new Date().toISOString().slice(0, 10), fromRent: oldRent, toRent: newRent, pct });

    lease.rentAmount = newRent as any;
    if (newEnd) lease.endDate = newEnd;
    lease.escalation = { history } as any;
    return repo.save(lease);
  }

  /**
   * Staff onboards a tenant directly to a unit: get-or-create the tenant's user
   * + tenant membership (by email), create the active lease, and mark the unit
   * occupied — all in one step, skipping the listing/application funnel.
   */
  async addTenant(input: AddTenantInput): Promise<{ leaseId: string; tenantId: string }> {
    if (!input.email?.trim()) throw new BadRequestException('Tenant email is required.');
    if (!input.unitId) throw new BadRequestException('A unit is required.');
    if (!input.rentAmount || input.rentAmount <= 0) throw new BadRequestException('A rent amount is required.');
    if (!input.startDate) throw new BadRequestException('A lease start date is required.');

    const tenantId = await this.identity.ensureTenantUser(
      input.email.trim(), input.name?.trim(), input.phone?.trim(),
    );
    const lease = await this.createLease({
      unitId: input.unitId,
      tenantId,
      rentAmount: input.rentAmount,
      startDate: input.startDate,
      endDate: input.endDate,
      type: input.type,
    });
    await this.tenant.getManager().query(`UPDATE units SET status = 'occupied' WHERE id = $1`, [input.unitId]);

    // Raise the first (pro-rated) rent invoice for the start month. Tolerant of
    // failure so a billing hiccup never blocks tenant onboarding.
    try {
      const period = input.startDate.slice(0, 7);
      const pr = prorateFirstMonth(Number(input.rentAmount), input.startDate);
      await this.invoices.generateRentInvoice({
        leaseId: lease.id,
        tenantId,
        period,
        dueDate: input.startDate,
        rentAmount: pr.amount,
        description: pr.prorated ? `Rent ${period} (pro-rata ${pr.days}/${pr.daysInMonth} days)` : `Rent ${period}`,
      });
    } catch (e: any) {
      this.log.error(`First invoice for lease ${lease.id} failed: ${e.message} (run billing manually)`);
    }

    // Generate the lease agreement and email the tenant a signing link.
    await this.leaseAgreements.createForLease({
      leaseId: lease.id,
      tenantId,
      unitId: input.unitId,
      tenantName: input.name,
      tenantEmail: input.email,
      rentAmount: Number(input.rentAmount),
      startDate: input.startDate,
      endDate: input.endDate,
    }).catch((e) => this.log.error(`Lease agreement generation failed: ${e.message}`));

    // Optional: record a referral commission for the introducing agent.
    if (input.referredByAgentId) {
      await this.agents.recordTenantReferral(input.referredByAgentId, input.name, Number(input.rentAmount))
        .catch((e) => this.log.error(`Agent commission record failed: ${e.message}`));
    }

    return { leaseId: lease.id, tenantId };
  }

  /** Create an active lease (used by the applicant funnel on approval). */
  createLease(input: CreateLeaseInput): Promise<Lease> {
    const repo = this.tenant.getRepository(Lease);
    return repo.save(
      repo.create({
        vendorId: this.tenant.vendorId ?? undefined,
        unitId: input.unitId,
        tenantId: input.tenantId,
        type: input.type ?? 'fixed',
        status: 'active',
        startDate: input.startDate,
        endDate: input.endDate,
        rentAmount: input.rentAmount,
        billingCycle: input.billingCycle ?? 'monthly',
      }),
    );
  }
}
