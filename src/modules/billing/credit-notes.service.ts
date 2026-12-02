import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '@common/tenancy/tenant-context.service';
import { LedgerService } from '@modules/accounting/ledger.service';
import { AccountingService } from '@modules/accounting/accounting.service';
import { NotificationsService } from '@modules/notifications/notifications.service';
import { Invoice, InvoiceLineItem } from './invoice.entity';
import { nextCreditNoteNumber } from './invoice-number';
import { checkCredit, splitCredit } from './credit-note-calc';
import { applyPayment } from './payment-alloc';

/**
 * Credit notes: the only way to reduce or cancel an issued tax invoice. Each
 * names its invoice, carries a reason, reverses its share of the invoice's
 * ledger posting, and counts against the invoice's outstanding balance.
 */
@Injectable()
export class CreditNotesService {
  constructor(
    private readonly tenant: TenantContextService,
    private readonly ledger: LedgerService,
    private readonly accounting: AccountingService,
    private readonly notifications: NotificationsService,
  ) {}

  async listForInvoice(invoiceId: string) {
    return this.tenant.getManager().query(
      `SELECT id, number, reason, total::float8 AS total, tax::float8 AS tax, created_at AS "createdAt"
         FROM credit_notes WHERE invoice_id = $1 ORDER BY created_at`, [invoiceId],
    );
  }

  async create(invoiceId: string, body: { amount?: unknown; reason?: unknown; email?: boolean }) {
    const m = this.tenant.getManager();
    const invoices = this.tenant.getRepository(Invoice);
    const invoice = await invoices.findOne({ where: { id: invoiceId } });
    if (!invoice) throw new NotFoundException('Invoice not found');
    const [{ credited, paid }] = await m.query(
      `SELECT COALESCE((SELECT SUM(total) FROM credit_notes WHERE invoice_id = $1), 0)::float8 AS credited,
              COALESCE((SELECT SUM((a->>'amount')::numeric) FROM payments pay,
                          jsonb_array_elements(CASE WHEN jsonb_typeof(pay.allocation) = 'array' THEN pay.allocation ELSE '[]'::jsonb END) a
                         WHERE pay.status = 'succeeded' AND (a->>'invoiceId') = $1::text), 0)::float8 AS paid`,
      [invoiceId],
    );
    const ok = checkCredit({ amount: body?.amount, reason: body?.reason, invoiceTotal: Number(invoice.total), alreadyCredited: credited, status: invoice.status });
    if ('error' in ok) throw new BadRequestException(ok.error);

    const lines = (invoice.lineItems ?? []) as InvoiceLineItem[];
    const split = splitCredit(lines, Number(invoice.total), ok.amount);
    const [ar, income, vat, recovery] = await Promise.all([
      this.accounting.resolveAccount('ACCOUNTS_RECEIVABLE'),
      this.accounting.resolveAccount('RENTAL_INCOME'),
      this.accounting.resolveAccount('VAT_OUTPUT'),
      split.recovery > 0 ? this.accounting.resolveAccount('EXPENSE_RECOVERY') : Promise.resolve(null),
    ]);
    const vendorId = this.tenant.vendorId ?? '';
    const number = await nextCreditNoteNumber(m, vendorId);
    const txnId = await this.ledger.post({
      lines: [
        ...(split.income > 0 ? [{ accountId: income.id, debit: split.income, entityRef: `credit_note:${number}` }] : []),
        ...(recovery && split.recovery > 0 ? [{ accountId: recovery.id, debit: split.recovery, entityRef: `credit_note:${number}` }] : []),
        ...(split.tax > 0 ? [{ accountId: vat.id, debit: split.tax, entityRef: `credit_note:${number}` }] : []),
        { accountId: ar.id, credit: ok.amount, entityRef: `invoice:${invoice.id}` },
      ],
    });
    const [row] = await m.query(
      `INSERT INTO credit_notes (vendor_id, number, invoice_id, lease_id, tenant_id, reason, subtotal, tax, total, bill_to, ledger_txn_id, created_by)
       SELECT $1, $2, i.id, i.lease_id, i.tenant_id, $3, $4, $5, $6, i.bill_to, $7, $8 FROM invoices i WHERE i.id = $9
       RETURNING id, number`,
      [vendorId, number, ok.reason, split.net, split.tax, ok.amount, txnId, this.tenant.get()?.userId ?? null, invoice.id],
    );

    // Paid and credited together settle the invoice; fully credited with
    // nothing paid is a cancelled invoice.
    const { status } = applyPayment(Number(invoice.total), 0, paid + credited + ok.amount);
    if (status === 'paid') invoice.status = paid > 0 ? 'paid' : 'void';
    else if (invoice.status !== 'overdue') invoice.status = 'partly_paid';
    await invoices.save(invoice);

    const emailed = body?.email ? (await this.send(row.id)).emailed : false;
    return { ...row, emailed, invoiceStatus: invoice.status };
  }

  async send(id: string): Promise<{ emailed: boolean }> {
    const [cn] = await this.tenant.getManager().query(
      `SELECT cn.id, cn.number, cn.total::float8 AS total, i.number AS "invoiceNumber",
              COALESCE(cn.tenant_id, l.tenant_id) AS "tenantId", tu.email
         FROM credit_notes cn JOIN invoices i ON i.id = cn.invoice_id
         LEFT JOIN leases l ON l.id = cn.lease_id
         LEFT JOIN users tu ON tu.id = COALESCE(cn.tenant_id, l.tenant_id)
        WHERE cn.id = $1`, [id],
    );
    if (!cn) throw new NotFoundException('Credit note not found');
    if (!cn.tenantId || !cn.email) return { emailed: false };
    await this.notifications.enqueue({
      vendorId: this.tenant.vendorId ?? '',
      userId: cn.tenantId,
      template: 'CREDIT_NOTE_ISSUED',
      channels: ['email'],
      payload: { number: cn.number, invoiceNumber: cn.invoiceNumber ?? '', amount: Number(cn.total).toFixed(2), currency: 'ZAR', creditNoteId: cn.id },
    });
    await this.tenant.getManager().query(`UPDATE credit_notes SET delivered_at = COALESCE(delivered_at, now()) WHERE id = $1`, [id]);
    return { emailed: true };
  }
}
