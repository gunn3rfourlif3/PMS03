import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '@common/tenancy/tenant-context.service';
import { LedgerService } from '@modules/accounting/ledger.service';
import { AccountingService } from '@modules/accounting/accounting.service';
import { TAX_PROFILE } from '@providers/policy/policy.module';
import { TaxProfile } from '@providers/policy/policy.interfaces';
import { NotificationsService } from '@modules/notifications/notifications.service';
import { Invoice, InvoiceKind, InvoiceLineItem } from './invoice.entity';
import { buildOnceOffInvoice, buildRentInvoice, checkOnceOffLines } from './invoice-calc';
import { nextInvoiceNumber } from './invoice-number';
import { payerReference } from '@providers/payment/stitch-refs';
import { invoiceOutstanding, OWING_INVOICE_STATUSES } from '@common/database/invoice-outstanding';
import { buildRecoveryLines, RecoverableReading } from '@modules/utilities/utility-recovery';
import { VatSettingsService } from './vat-settings.service';

export interface GenerateRentInvoiceInput {
  leaseId: string;
  tenantId?: string;
  period: string;
  dueDate: string;
  rentAmount: number;
  description?: string; // overrides the default "Rent <period>" line label
  documentUrl?: string; // if set, the invoice email links to this rendered document
}

export interface CreateOnceOffInput {
  leaseId: string;
  dueDate: string;
  lines: unknown; // checked by checkOnceOffLines
}

/**
 * Creates a rent invoice AND its balancing ledger transaction, atomically:
 *   Dr Accounts Receivable total / Cr Rental Income net / Cr VAT Output tax
 * The invoice is append-only; it stores the ledger transaction id for trace.
 */
@Injectable()
export class InvoiceService {
  private readonly logger = new Logger(InvoiceService.name);

  constructor(
    private readonly tenant: TenantContextService,
    private readonly ledger: LedgerService,
    private readonly accounting: AccountingService,
    private readonly notifications: NotificationsService,
    @Inject(TAX_PROFILE) private readonly tax: TaxProfile,
    private readonly vatSettings: VatSettingsService,
  ) {}

  async generateRentInvoice(input: GenerateRentInvoiceInput): Promise<Invoice> {
    // VAT only for a VAT-registered agency letting commercially; residential
    // rent is exempt (see vatApplies). Decided here so no caller can forget.
    const vatRule = await this.vatSettings.forLease(input.leaseId);

    // Utilities, when the agency bills them: the unit's submeter readings not
    // yet on any invoice, at actual cost (utility-recovery.ts). Locked FOR
    // UPDATE and marked with this invoice below, in the same transaction, so a
    // reading is billed exactly once even if two runs overlap.
    const utilities = vatRule.billUtilities && vatRule.unitId
      ? buildRecoveryLines(await this.unbilledReadings(vatRule.unitId), input.period)
      : { lines: [], skipped: [], total: 0 };

    const { lineItems, total } = buildRentInvoice(
      [
        { kind: 'rent', description: input.description ?? `Rent ${input.period}`, amount: input.rentAmount },
        ...utilities.lines.map((l) => ({ kind: l.kind, description: l.description, amount: l.amount })),
      ],
      vatRule.applies ? this.tax : null,
      { vatNumber: vatRule.vatNumber },
    );

    const [ar, income, vat, recovery] = await Promise.all([
      this.accounting.resolveAccount('ACCOUNTS_RECEIVABLE'),
      this.accounting.resolveAccount('RENTAL_INCOME'),
      this.accounting.resolveAccount('VAT_OUTPUT'),
      utilities.total > 0 ? this.accounting.resolveAccount('EXPENSE_RECOVERY') : Promise.resolve(null),
    ]);

    const taxLine = lineItems.find((li) => li.kind === 'tax');
    const rentLine = lineItems.find((li) => li.kind === 'rent');
    const utilityTotal = Math.round(
      lineItems.filter((li) => li.kind === 'utility').reduce((s, li) => s + li.amount, 0) * 100,
    ) / 100;

    // Utilities credit Expense Recovery, not Rental Income: they are the
    // municipality's charge passed through at cost, not the agency's earnings.
    return this.issue({
      kind: 'monthly',
      leaseId: input.leaseId,
      tenantId: input.tenantId,
      period: input.period,
      dueDate: input.dueDate,
      lineItems,
      total,
      credits: [
        { accountId: income.id, credit: rentLine?.amount ?? 0 },
        ...(recovery && utilityTotal > 0 ? [{ accountId: recovery.id, credit: utilityTotal }] : []),
        ...(taxLine ? [{ accountId: vat.id, credit: taxLine.amount }] : []),
      ],
      ar: ar.id,
      billedReadingIds: utilities.lines.flatMap((l) => l.readingIds),
      documentUrl: input.documentUrl,
    });
  }

  /**
   * A once-off invoice issued by staff: damage, a replacement key, a fee.
   * Any lease of the agency's, ended ones included (damage is found at
   * move-out). Collected for the owner like rent: payments against it reach
   * the owner's statement, so it credits Rental Income as rent does.
   */
  async createOnceOff(input: CreateOnceOffInput): Promise<Invoice> {
    const checked = checkOnceOffLines(input?.lines);
    if ('error' in checked) throw new BadRequestException(checked.error);
    const today = saToday();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input?.dueDate ?? '')) || Number.isNaN(Date.parse(`${input.dueDate}T00:00:00Z`))) {
      throw new BadRequestException('Choose a due date.');
    }
    if (input.dueDate < today) throw new BadRequestException('The due date cannot be before today.');

    const [lease] = await this.tenant.getManager().query(
      `SELECT id, tenant_id AS "tenantId" FROM leases WHERE id = $1 AND deleted_at IS NULL`,
      [input.leaseId],
    );
    if (!lease) throw new NotFoundException('Lease not found');

    const wantsVat = checked.lines.some((l) => l.vatType === 'standard');
    const vatSettings = wantsVat ? await this.vatSettings.get() : null;
    if (wantsVat && !vatSettings?.registered) {
      throw new BadRequestException('VAT can only be charged once your agency is VAT-registered (Settings → VAT).');
    }
    const { lineItems, total } = buildOnceOffInvoice(checked.lines, wantsVat ? this.tax : null, { vatNumber: vatSettings?.number });

    const [ar, income, vat] = await Promise.all([
      this.accounting.resolveAccount('ACCOUNTS_RECEIVABLE'),
      this.accounting.resolveAccount('RENTAL_INCOME'),
      this.accounting.resolveAccount('VAT_OUTPUT'),
    ]);
    const taxLine = lineItems.find((li) => li.kind === 'tax');
    const net = Math.round((total - (taxLine?.amount ?? 0)) * 100) / 100;

    return this.issue({
      kind: 'once_off',
      leaseId: lease.id,
      tenantId: lease.tenantId ?? undefined,
      period: today.slice(0, 7),
      dueDate: input.dueDate,
      lineItems,
      total,
      ar: ar.id,
      credits: [
        { accountId: income.id, credit: net },
        ...(taxLine ? [{ accountId: vat.id, credit: taxLine.amount }] : []),
      ],
    });
  }

  /**
   * Email an issued invoice to the tenant again (with its PDF). Built from the
   * stored invoice, so a resend is exactly what was issued.
   */
  async resend(invoiceId: string): Promise<{ queued: boolean; reason?: string }> {
    const invoice = await this.tenant.getRepository(Invoice).findOne({ where: { id: invoiceId } });
    if (!invoice) throw new NotFoundException('Invoice not found');
    if (invoice.status === 'void') throw new BadRequestException('A void invoice is not sent.');
    const [lease] = await this.tenant.getManager().query(`SELECT tenant_id AS "tenantId" FROM leases WHERE id = $1`, [invoice.leaseId]);
    const tenantId = invoice.tenantId ?? lease?.tenantId;
    if (!tenantId) return { queued: false, reason: 'no_tenant' };
    await this.notifyIssued(invoice, tenantId, undefined, ['email']);
    return { queued: true };
  }

  /**
   * Email a tenant everything they owe today: each unpaid invoice with its
   * number, reference and amount, the total, and how to pay. At most one a day
   * per tenant, so a double click — or two staff members — cannot send twice.
   */
  async remindArrears(tenantId: string): Promise<{ queued: true; total: number; invoices: number }> {
    const m = this.tenant.getManager();
    const [recent] = await m.query(
      `SELECT 1 FROM notifications
        WHERE user_id = $1 AND template = 'ARREARS_REMINDER' AND created_at > now() - interval '24 hours'
        LIMIT 1`,
      [tenantId],
    );
    if (recent) throw new BadRequestException('A reminder was already sent to this tenant in the last 24 hours.');
    const owing: Array<{ id: string; number: string | null; period: string; kind: string; dueDate: string; outstanding: number; firstLine: string | null }> = await m.query(
      `SELECT i.id, i.number, i.period, i.kind, i.due_date::text AS "dueDate",
              (i.line_items->0->>'description') AS "firstLine",
              ${invoiceOutstanding('i')}::float8 AS outstanding
         FROM invoices i
         LEFT JOIN leases l ON l.id = i.lease_id
        WHERE COALESCE(i.tenant_id, l.tenant_id) = $1
          AND i.status IN ${OWING_INVOICE_STATUSES}
          AND ${invoiceOutstanding('i')} > 0.004
        ORDER BY i.due_date`,
      [tenantId],
    );
    if (owing.length === 0) throw new BadRequestException('This tenant owes nothing on their invoices.');
    const total = Math.round(owing.reduce((s, i) => s + Number(i.outstanding), 0) * 100) / 100;
    const bank = await this.vatSettings.getBanking();
    await this.notifications.enqueue({
      vendorId: this.tenant.vendorId ?? '',
      userId: tenantId,
      template: 'ARREARS_REMINDER',
      channels: ['email'],
      payload: {
        total: total.toFixed(2), count: String(owing.length), currency: 'ZAR',
        invoices: owing.map((i) => ({
          number: i.number ?? '', period: i.period, kind: i.kind, dueDate: i.dueDate,
          description: i.firstLine ?? '', amount: Number(i.outstanding), reference: payerReference(i.id),
        })),
        bank: bank ? { bank: bank.bank, accountHolder: bank.accountHolder, accountNumber: bank.accountNumber, branchCode: bank.branchCode } : null,
        issuedOn: saToday(),
      },
    });
    return { queued: true, total, invoices: owing.length };
  }

  /**
   * The one way an invoice comes into being: ledger posting, number, row,
   * utility readings claimed, tenant told — all inside the caller's
   * transaction, so a failure anywhere leaves no trace and no gap in the
   * numbering.  Dr Accounts Receivable total / Cr each credit.
   */
  private async issue(p: {
    kind: InvoiceKind;
    leaseId: string;
    tenantId?: string;
    period: string;
    dueDate: string;
    lineItems: InvoiceLineItem[];
    total: number;
    ar: string;
    credits: Array<{ accountId: string; credit: number }>;
    billedReadingIds?: string[];
    documentUrl?: string;
  }): Promise<Invoice> {
    const txnId = await this.ledger.post({
      lines: [
        { accountId: p.ar, debit: p.total, entityRef: `lease:${p.leaseId}` },
        ...p.credits.filter((c) => c.credit > 0),
      ],
    });

    const vendorId = this.tenant.vendorId ?? '';
    const number = await nextInvoiceNumber(this.tenant.getManager(), vendorId);
    const repo = this.tenant.getRepository(Invoice);
    const saved = await repo.save(repo.create({
      vendorId: vendorId || undefined,
      number,
      kind: p.kind,
      leaseId: p.leaseId,
      tenantId: p.tenantId,
      period: p.period,
      dueDate: p.dueDate,
      status: 'issued',
      total: p.total,
      lineItems: p.lineItems,
      ledgerTxnId: txnId,
    }));

    if (p.billedReadingIds && p.billedReadingIds.length > 0) {
      await this.tenant.getManager().query(
        `UPDATE utility_readings SET invoice_id = $1, updated_at = now()
          WHERE id = ANY($2::uuid[]) AND invoice_id IS NULL`,
        [saved.id, p.billedReadingIds],
      );
    }
    this.logger.debug(`Invoice ${number} (${p.kind} ${p.period}) total ${p.total} txn ${txnId}`);

    if (p.tenantId) await this.notifyIssued(saved, p.tenantId, p.documentUrl);
    return saved;
  }

  private async notifyIssued(invoice: Invoice, tenantId: string, documentUrl?: string, channels?: Array<'email' | 'push'>): Promise<void> {
    const lines = invoice.lineItems ?? [];
    const taxLine = lines.find((li) => li.kind === 'tax');
    const total = Number(invoice.total);
    // Empty unless VAT was charged; then the tenant sees the split and the
    // agency's VAT number, as a tax invoice must state.
    const vatBreakdown = taxLine
      ? ` (subtotal ZAR ${(total - taxLine.amount).toFixed(2)} + VAT ZAR ${Number(taxLine.amount).toFixed(2)}` +
        (taxLine.vatNumber ? `, VAT no. ${taxLine.vatNumber})` : ')')
      : '';
    // Where the charge is for, so the email can say so. RLS-scoped read.
    const [where] = await this.tenant.getManager().query(
      `SELECT u.label AS "unitLabel", p.name AS "propertyName"
         FROM leases l JOIN units u ON u.id = l.unit_id JOIN properties p ON p.id = u.property_id
        WHERE l.id = $1`,
      [invoice.leaseId],
    );
    const issuedOn = invoice.createdAt ? saToday(new Date(invoice.createdAt)) : saToday();
    await this.notifications.enqueue({
      vendorId: this.tenant.vendorId ?? '',
      userId: tenantId,
      template: invoice.kind === 'once_off' ? 'INVOICE_ISSUED' : 'RENT_INVOICE_ISSUED',
      ...(channels ? { channels } : {}),
      payload: {
        period: invoice.period, amount: total.toFixed(2), vatBreakdown, dueDate: invoice.dueDate, currency: 'ZAR',
        // For the invoice layout (templates.ts → rentInvoiceEmail).
        lines,
        number: invoice.number ?? '',
        // The reference the bank-statement matcher recognises (statement-import.ts).
        reference: payerReference(invoice.id),
        issuedOn,
        unitLabel: where?.unitLabel ?? '',
        propertyName: where?.propertyName ?? '',
        invoiceLink: documentUrl ? `\n\nView your invoice here: ${documentUrl}` : '',
        invoiceUrl: documentUrl ?? '',
        // The notifications processor attaches this invoice's PDF to the email.
        invoiceId: invoice.id,
      },
    });
  }

  /**
   * A unit's unbilled submeter readings, locked for this transaction. Only
   * meters on the unit itself: a bulk meter hangs off the property, and its
   * cost is the landlord's (buildRecoveryLines refuses one anyway).
   */
  private async unbilledReadings(unitId: string): Promise<RecoverableReading[]> {
    return this.tenant.getManager().query(
      `SELECT r.id, r.meter_id AS "meterId", m.unit_id AS "unitId", m.kind,
              r.reading_date::text AS "readingDate",
              r.consumption::float8 AS consumption, r.cost::float8 AS cost, r.estimated
         FROM utility_readings r
         JOIN utility_meters m ON m.id = r.meter_id
        WHERE m.unit_id = $1
          AND r.invoice_id IS NULL
          AND r.deleted_at IS NULL
          AND m.deleted_at IS NULL
          AND r.reading_date <= current_date
        ORDER BY r.reading_date
        FOR UPDATE OF r`,
      [unitId],
    );
  }
}

/** Today's date in South Africa, YYYY-MM-DD. */
export function saToday(at: Date = new Date()): string {
  return new Date(at.getTime() + 2 * 3600 * 1000).toISOString().slice(0, 10);
}
