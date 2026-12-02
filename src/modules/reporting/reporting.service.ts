import { Injectable } from '@nestjs/common';
import { TenantContextService } from '@common/tenancy/tenant-context.service';
import { collectionRate } from './reporting-calc';
import { ArrearsBasis, buildTenantArrears, LeaseInfo, OwingInvoice } from './tenant-arrears';
import {
  invoiceOutstanding,
  OWING_INVOICE_STATUSES,
  COLLECTED_FOR_PERIOD,
} from '@common/database/invoice-outstanding';
import {
  PortfolioUnit,
  PortfolioUnitRow,
  PortfolioSummary,
  deriveUnitState,
  summarisePortfolio,
} from './portfolio-state';

/**
 * Read-only management reports. All queries run through the request's RLS-scoped
 * EntityManager, so every figure is automatically limited to the caller's vendor.
 */
@Injectable()
export class ReportingService {
  constructor(private readonly tenant: TenantContextService) {}

  ping(): string {
    return 'Reporting module ready';
  }

  /**
   * Active leases with unit, rent, and current outstanding balance.
   *
   * `outstanding` is the sum of what each unpaid invoice STILL owes, not the
   * sum of their totals — see `invoiceOutstanding`. Staff capture cash against
   * this column, so a figure that ignores a part-payment gets the same rent
   * banked twice.
   */
  rentRoll(): Promise<unknown[]> {
    return this.tenant.getManager().query(`
      SELECT l.id AS lease_id, u.label AS unit, l.tenant_id, l.rent_amount, l.status,
             tu.name AS tenant_name, p.name AS property_name,
             COALESCE(SUM(${invoiceOutstanding('i')}), 0) AS outstanding
      FROM leases l
      JOIN units u ON u.id = l.unit_id
      -- Names for the dashboard's rent roll, which until now read a tenant field
      -- this query never returned. Same joins mandates.service already makes
      -- under the tenant-scoped manager.
      LEFT JOIN users tu ON tu.id = l.tenant_id
      LEFT JOIN properties p ON p.id = u.property_id
      LEFT JOIN invoices i
             ON i.lease_id = l.id
            AND i.status IN ${OWING_INVOICE_STATUSES}
      WHERE l.status = 'active'
      GROUP BY l.id, u.label, l.tenant_id, l.rent_amount, l.status, tu.name, p.name
      ORDER BY u.label;
    `);
  }

  /**
   * Outstanding invoice value split into "not yet due" plus days-past-due
   * buckets. The buckets always reconcile to the total:
   *   notYetDue + 0-30 + 31-60 + 61-90 + 90+ = total (outstanding)
   * True arrears (money actually late) = total - notYetDue.
   */
  async arrearsAging(): Promise<Record<string, number>> {
    const rows = await this.tenant.getManager().query(`
      WITH owing AS (
        SELECT i.due_date,
               ${invoiceOutstanding('i')} AS outstanding
          FROM invoices i
         WHERE i.status IN ${OWING_INVOICE_STATUSES}
      )
      SELECT
        COALESCE(SUM(CASE WHEN due_date > CURRENT_DATE THEN outstanding ELSE 0 END),0) AS "not_due",
        COALESCE(SUM(CASE WHEN CURRENT_DATE - due_date BETWEEN 0 AND 30  THEN outstanding ELSE 0 END),0) AS "d0_30",
        COALESCE(SUM(CASE WHEN CURRENT_DATE - due_date BETWEEN 31 AND 60 THEN outstanding ELSE 0 END),0) AS "d31_60",
        COALESCE(SUM(CASE WHEN CURRENT_DATE - due_date BETWEEN 61 AND 90 THEN outstanding ELSE 0 END),0) AS "d61_90",
        COALESCE(SUM(CASE WHEN CURRENT_DATE - due_date > 90 THEN outstanding ELSE 0 END),0) AS "d90_plus",
        COALESCE(SUM(outstanding),0) AS "total_outstanding"
      FROM owing;
    `);
    const r = rows[0] ?? {};
    const notYetDue = Number(r.not_due ?? 0);
    const total = Number(r.total_outstanding ?? 0);
    return {
      notYetDue,
      '0-30': Number(r.d0_30 ?? 0),
      '31-60': Number(r.d31_60 ?? 0),
      '61-90': Number(r.d61_90 ?? 0),
      '90+': Number(r.d90_plus ?? 0),
      arrears: total - notYetDue,
      total,
    };
  }

  /**
   * How much the agency is managing, and what their agreement covers.
   *
   * DELIBERATELY NOT AN ENFORCEMENT MECHANISM. Nothing in the product reads
   * this to block anything: a cap that stops an agency adding a unit stops
   * them onboarding a tenant, and on a sealed on-site box there is no way to
   * lift it remotely — so the failure would land on a Friday afternoon with a
   * lease waiting and no remedy. The count is here because an agency wants to
   * know its own size, and because a licence conversation is better had from a
   * number both sides can see than from a surprise at renewal.
   *
   * `licencedUnits` is null unless `LICENCED_UNITS` is set, which is only on a
   * perpetual on-site installation. Every other deployment gets the portfolio
   * count alone and no licence language at all.
   *
   * Two cheap COUNTs rather than `portfolioState()`, which builds a row per
   * unit and is far too much work for a figure on a settings page.
   */
  async licenceState(): Promise<{
    units: number; properties: number; licencedUnits: number | null;
  }> {
    const rows = await this.tenant.getManager().query(`
      SELECT
        (SELECT COUNT(*) FROM units u
           JOIN properties p ON p.id = u.property_id AND p.deleted_at IS NULL
          WHERE u.deleted_at IS NULL)::int AS units,
        (SELECT COUNT(*) FROM properties WHERE deleted_at IS NULL)::int AS properties
    `);
    const raw = process.env.LICENCED_UNITS;
    const licenced = raw === undefined || raw.trim() === '' ? null : Number(raw);
    return {
      units: Number(rows[0]?.units ?? 0),
      properties: Number(rows[0]?.properties ?? 0),
      licencedUnits: Number.isFinite(licenced as number) && (licenced as number) > 0 ? (licenced as number) : null,
    };
  }

  /**
   * Period income statement (cash basis): rent collected in the period, less
   * expenses incurred, plus management-fee income earned on owner statements.
   */
  async incomeStatement(period: string): Promise<{
    period: string; rentCollected: number; managementFees: number; expenses: number; netOperating: number;
  }> {
    const rows = await this.tenant.getManager().query(
      `
      SELECT
        (${COLLECTED_FOR_PERIOD}) AS rent_collected,
        (SELECT COALESCE(SUM(management_fee),0) FROM owner_statements WHERE period = $1) AS mgmt_fees,
        (SELECT COALESCE(SUM(amount),0) FROM expenses WHERE to_char(incurred_on,'YYYY-MM') = $1) AS expenses;
      `,
      [period],
    );
    const r = rows[0] ?? {};
    const rentCollected = Number(r.rent_collected ?? 0);
    const managementFees = Number(r.mgmt_fees ?? 0);
    const expenses = Number(r.expenses ?? 0);
    return { period, rentCollected, managementFees, expenses, netOperating: rentCollected + managementFees - expenses };
  }

  /** Billed vs collected for a 'YYYY-MM' period, with collection rate. */
  async collectionSummary(period: string): Promise<{
    period: string; billed: number; collected: number; collectionRate: number; invoices: number;
  }> {
    const rows = await this.tenant.getManager().query(
      `
      SELECT
        (SELECT COALESCE(SUM(total),0) FROM invoices WHERE period = $1) AS billed,
        (SELECT count(*)::int FROM invoices WHERE period = $1) AS invoices,
        (${COLLECTED_FOR_PERIOD}) AS collected;
      `,
      [period],
    );
    const billed = Number(rows[0]?.billed ?? 0);
    const collected = Number(rows[0]?.collected ?? 0);
    const invoices = Number(rows[0]?.invoices ?? 0);
    return { period, billed, collected, collectionRate: collectionRate(billed, collected), invoices };
  }

  /**
   * One row per unit with everything the god's-eye view paints: occupancy, the
   * live lease, arrears age, open tickets and the last completed inspection.
   *
   * RLS scopes this to the caller's agency, so the result is one agency's whole
   * portfolio — there is no cross-vendor variant by design.
   *
   * `outstanding` is what each unpaid invoice STILL owes, net of payments
   * allocated to it, from the one definition in `invoiceOutstanding`. It used
   * to sum invoice totals, agreeing with `arrearsAging()` and `rentRoll()` on
   * a known overstatement; all three now agree on the real figure, and so does
   * the record-payment modal.
   *
   * `today` is resolved once here and passed into the pure deriver so every
   * unit in one response is judged against the same date.
   */
  async portfolioState(
    today?: string,
  ): Promise<{ asOf: string; summary: PortfolioSummary; units: PortfolioUnit[] }> {
    const asOf = today ?? new Date().toISOString().slice(0, 10);

    const rows: Record<string, unknown>[] = await this.tenant.getManager().query(`
      SELECT
        u.id                          AS "unitId",
        u.property_id                 AS "propertyId",
        p.name                        AS "propertyName",
        u.label                       AS "label",
        u.status                      AS "unitStatus",
        l.id                          AS "leaseId",
        l.status                      AS "leaseStatus",
        to_char(l.end_date, 'YYYY-MM-DD')          AS "leaseEndDate",
        l.tenant_id                   AS "tenantId",
        COALESCE(l.rent_amount, 0)    AS "rentAmount",
        COALESCE(inv.outstanding, 0)  AS "outstanding",
        COALESCE(inv.max_days_overdue, 0)          AS "maxDaysOverdue",
        COALESCE(tk.open_tickets, 0)  AS "openTickets",
        COALESCE(tk.urgent_tickets, 0)             AS "urgentTickets",
        to_char(insp.last_inspection_on, 'YYYY-MM-DD') AS "lastInspectionOn"
      FROM units u
      JOIN properties p ON p.id = u.property_id AND p.deleted_at IS NULL
      LEFT JOIN LATERAL (
        SELECT l2.id, l2.status, l2.end_date, l2.tenant_id, l2.rent_amount
          FROM leases l2
         WHERE l2.unit_id = u.id
           AND l2.deleted_at IS NULL
           AND l2.status IN ('active', 'ending')
         ORDER BY l2.start_date DESC
         LIMIT 1
      ) l ON TRUE
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(${invoiceOutstanding('i')}), 0) AS outstanding,
               COALESCE(MAX(GREATEST(CURRENT_DATE - i.due_date, 0)), 0) AS max_days_overdue
          FROM invoices i
         WHERE i.lease_id = l.id
           AND i.status IN ${OWING_INVOICE_STATUSES}
      ) inv ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(*) FILTER (WHERE t.status IN ('open', 'assigned')) AS open_tickets,
               COUNT(*) FILTER (WHERE t.status IN ('open', 'assigned')
                                  AND t.priority = 'urgent')           AS urgent_tickets
          FROM tickets t
         WHERE t.unit_id = u.id
           AND t.deleted_at IS NULL
      ) tk ON TRUE
      LEFT JOIN LATERAL (
        SELECT MAX(i2.conducted_on) AS last_inspection_on
          FROM inspections i2
         WHERE i2.unit_id = u.id
           AND i2.deleted_at IS NULL
           AND i2.status IN ('completed', 'signed_off')
      ) insp ON TRUE
      WHERE u.deleted_at IS NULL
      ORDER BY p.name, u.label;
    `);

    // pg returns numeric columns as strings; coerce before the pure deriver so
    // the rules never compare a string to a number.
    const units = rows.map((r) =>
      deriveUnitState(
        {
          unitId: String(r.unitId),
          propertyId: String(r.propertyId),
          propertyName: String(r.propertyName ?? ''),
          label: String(r.label ?? ''),
          unitStatus: String(r.unitStatus ?? 'vacant'),
          leaseId: (r.leaseId as string | null) ?? null,
          leaseStatus: (r.leaseStatus as string | null) ?? null,
          leaseEndDate: (r.leaseEndDate as string | null) ?? null,
          tenantId: (r.tenantId as string | null) ?? null,
          rentAmount: Number(r.rentAmount ?? 0),
          outstanding: Number(r.outstanding ?? 0),
          maxDaysOverdue: Number(r.maxDaysOverdue ?? 0),
          openTickets: Number(r.openTickets ?? 0),
          urgentTickets: Number(r.urgentTickets ?? 0),
          lastInspectionOn: (r.lastInspectionOn as string | null) ?? null,
        } satisfies PortfolioUnitRow,
        asOf,
      ),
    );

    return { asOf, summary: summarisePortfolio(units), units };
  }

  /**
   * Arrears by tenant as at a date (tenant-arrears.ts does the arithmetic).
   *
   * "As at" is honest for the past: an invoice counts if it existed by then
   * and only payments received by the end of that day reduce it, so the
   * figure for 31 October is the same whenever it is run. An invoice "existed"
   * from the earlier of its creation and its due date — imported and
   * demo-seeded invoices carry a creation time later than the month they bill.
   * Deposits are as held today.
   */
  async tenantArrears(asAt: string, basis: ArrearsBasis) {
    const m = this.tenant.getManager();
    // End of the as-at day in South Africa (UTC+2, no daylight saving).
    const end = new Date(Date.parse(`${asAt}T00:00:00+02:00`) + 86400000).toISOString();
    const allocSql = `jsonb_array_elements(CASE WHEN jsonb_typeof(p.allocation) = 'array' THEN p.allocation ELSE '[]'::jsonb END)`;

    const invoices: OwingInvoice[] = await m.query(
      `WITH alloc AS (
         SELECT (a->>'invoiceId')::uuid AS invoice_id, SUM((a->>'amount')::numeric) AS amt
           FROM payments p, ${allocSql} a
          WHERE p.status = 'succeeded' AND COALESCE(p.received_at, p.created_at) < $1
          GROUP BY 1)
       SELECT i.id, i.number, i.kind, i.period, i.due_date::text AS "dueDate", i.lease_id AS "leaseId",
              COALESCE(i.tenant_id, l.tenant_id) AS "tenantId",
              (i.line_items->0->>'description') AS "firstLine",
              (i.total - COALESCE(alloc.amt, 0) - COALESCE(cn.amt, 0))::float8 AS outstanding
         FROM invoices i
         LEFT JOIN alloc ON alloc.invoice_id = i.id
         LEFT JOIN (SELECT invoice_id, SUM(total) AS amt FROM credit_notes WHERE created_at < $1 GROUP BY 1) cn ON cn.invoice_id = i.id
         LEFT JOIN leases l ON l.id = i.lease_id
        WHERE i.status <> 'void'
          AND LEAST(i.created_at, i.due_date::timestamptz) < $1
          AND i.total - COALESCE(alloc.amt, 0) - COALESCE(cn.amt, 0) > 0.004`,
      [end],
    );

    const credits: Array<{ tenantId: string; credit: number }> = await m.query(
      `SELECT p.tenant_id AS "tenantId",
              SUM(p.amount - COALESCE((SELECT SUM((a->>'amount')::numeric) FROM ${allocSql} a), 0))::float8 AS credit
         FROM payments p
        WHERE p.status = 'succeeded' AND p.tenant_id IS NOT NULL AND COALESCE(p.received_at, p.created_at) < $1
        GROUP BY 1
       HAVING SUM(p.amount - COALESCE((SELECT SUM((a->>'amount')::numeric) FROM ${allocSql} a), 0)) > 0.004`,
      [end],
    );

    const leaseIds = [...new Set(invoices.map((i) => i.leaseId))];
    const creditTenants = credits.map((c) => c.tenantId);
    const leases: LeaseInfo[] = leaseIds.length || creditTenants.length ? await m.query(
      `SELECT l.id AS "leaseId", l.tenant_id AS "tenantId", l.status, u.label AS "unitLabel",
              pr.id AS "propertyId", pr.name AS "propertyName", pr.owner_id AS "ownerId", o.name AS "ownerName",
              tu.name AS "tenantName", tu.email AS "tenantEmail", tu.phone AS "tenantPhone",
              COALESCE((SELECT SUM(d.amount) FROM deposits d WHERE d.lease_id = l.id AND d.status = 'held'), 0)::float8 AS deposit
         FROM leases l
         JOIN units u ON u.id = l.unit_id
         JOIN properties pr ON pr.id = u.property_id
         LEFT JOIN owners o ON o.id = pr.owner_id
         LEFT JOIN users tu ON tu.id = l.tenant_id
        WHERE l.id = ANY($1::uuid[]) OR l.tenant_id = ANY($2::uuid[])
        ORDER BY (l.status = 'active') DESC, l.start_date DESC`,
      [leaseIds, creditTenants],
    ) : [];

    const tenantIds = [...new Set([...leases.map((l) => l.tenantId).filter(Boolean) as string[], ...creditTenants])];
    const lastPaid: Array<{ tenantId: string; date: string; amount: number }> = tenantIds.length ? await m.query(
      `SELECT DISTINCT ON (p.tenant_id) p.tenant_id AS "tenantId",
              to_char(COALESCE(p.received_at, p.created_at) AT TIME ZONE 'Africa/Johannesburg', 'YYYY-MM-DD') AS date,
              p.amount::float8 AS amount
         FROM payments p
        WHERE p.status = 'succeeded' AND p.tenant_id = ANY($1::uuid[]) AND COALESCE(p.received_at, p.created_at) < $2
        ORDER BY p.tenant_id, COALESCE(p.received_at, p.created_at) DESC`,
      [tenantIds, end],
    ) : [];
    const reminders: Array<{ userId: string; at: string }> = tenantIds.length ? await m.query(
      `SELECT user_id AS "userId", MAX(created_at)::text AS at
         FROM notifications
        WHERE template = 'ARREARS_REMINDER' AND user_id = ANY($1::uuid[])
        GROUP BY user_id`,
      [tenantIds],
    ) : [];

    const built = buildTenantArrears({
      basis, asAt, invoices, leases,
      credits: new Map(credits.map((c) => [c.tenantId, Number(c.credit)])),
      lastPayments: new Map(lastPaid.map((p) => [p.tenantId, { date: p.date, amount: Number(p.amount) }])),
      lastReminders: new Map(reminders.map((r) => [r.userId, r.at])),
    });
    return { asAt, basis, ...built };
  }
}
