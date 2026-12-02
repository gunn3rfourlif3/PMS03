import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Job } from 'bullmq';
import {
  QUEUE_BILLING,
  JOB_GENERATE_RENT_INVOICES,
  JOB_APPLY_DUNNING,
} from '@common/queue/queue.constants';
import { TenantRunner } from '@common/tenancy/tenant-runner.service';
import { TenantContextService } from '@common/tenancy/tenant-context.service';
import { InvoiceService } from './invoice.service';
import { DunningService } from './dunning.service';
import { dueDateFor, normaliseInvoicing } from './vat-settings.service';

interface LeaseRow {
  vendor_id: string;
  lease_id: string;
  tenant_id: string | null;
  rent_amount: string;
}
interface OverdueRow {
  vendor_id: string;
  invoice_id: string;
}

/**
 * Single worker for the billing queue; dispatches by job name. Both jobs pull an
 * inherently cross-tenant worklist via SECURITY DEFINER functions, then do their
 * writes per-vendor inside TenantRunner so everything stays RLS-scoped.
 */
@Processor(QUEUE_BILLING)
export class BillingProcessor extends WorkerHost {
  private readonly logger = new Logger(BillingProcessor.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly tenantRunner: TenantRunner,
    private readonly invoices: InvoiceService,
    private readonly dunning: DunningService,
    private readonly tenant: TenantContextService,
  ) {
    super();
  }

  async process(job: Job): Promise<{ processed: number }> {
    switch (job.name) {
      case JOB_GENERATE_RENT_INVOICES:
        return { processed: await this.generateInvoices(job) };
      case JOB_APPLY_DUNNING:
        return { processed: await this.applyDunning() };
      default:
        return { processed: 0 };
    }
  }

  private async generateInvoices(job: Job): Promise<number> {
    const data = (job.data ?? {}) as { period?: string; dueDate?: string; vendorId?: string };
    // The monthly schedule sends no period: bill the month the job fires in.
    const now = new Date();
    const period = data.period ?? `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;

    const all: LeaseRow[] = await this.dataSource.query(
      'SELECT * FROM billing_active_leases($1)',
      [period],
    );
    // A run started from an agency's back office bills THAT agency only. Only
    // the monthly schedule, which carries no vendorId, bills everyone.
    const rows = data.vendorId ? all.filter((r) => r.vendor_id === data.vendorId) : all;
    const byVendor = this.groupBy(rows, (r) => r.vendor_id);

    let generated = 0;
    for (const [vendorId, leases] of byVendor) {
      await this.tenantRunner.runInVendorContext(vendorId, async () => {
        // Each agency's own due-day rule, unless the run named a date.
        const [cfg] = await this.tenant.getManager().query(`SELECT config->'invoicing' AS inv FROM vendors WHERE id = $1`, [vendorId]);
        const dueDate = data.dueDate ?? dueDateFor(period, normaliseInvoicing(cfg?.inv).dueDay);
        for (const l of leases) {
          await this.invoices.generateRentInvoice({
            leaseId: l.lease_id,
            tenantId: l.tenant_id ?? undefined,
            period,
            dueDate,
            rentAmount: Number(l.rent_amount),
          });
          generated += 1;
        }
      });
    }
    this.logger.log(`Generated ${generated} invoices for ${period}${data.vendorId ? ` (vendor ${data.vendorId})` : ' (all vendors)'}`);
    return generated;
  }

  private async applyDunning(): Promise<number> {
    const rows: OverdueRow[] = await this.dataSource.query(
      'SELECT * FROM overdue_invoices()',
    );
    const byVendor = this.groupBy(rows, (r) => r.vendor_id);

    let applied = 0;
    for (const [vendorId, list] of byVendor) {
      await this.tenantRunner.runInVendorContext(vendorId, async () => {
        applied += await this.dunning.applyForInvoices(list.map((r) => r.invoice_id));
      });
    }
    this.logger.log(`Applied dunning to ${applied} invoices`);
    return applied;
  }

  private groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
    const map = new Map<string, T[]>();
    for (const r of rows) {
      const k = key(r);
      const bucket = map.get(k);
      if (bucket) bucket.push(r);
      else map.set(k, [r]);
    }
    return map;
  }
}
