import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '@common/tenancy/tenant-context.service';
import { TAX_PROFILE } from '@providers/policy/policy.module';
import { TaxProfile } from '@providers/policy/policy.interfaces';
import { NotificationsService } from '@modules/notifications/notifications.service';
import { buildOnceOffInvoice, checkOnceOffLines } from './invoice-calc';
import { nextQuoteNumber } from './invoice-number';
import { InvoiceService, saToday } from './invoice.service';
import { VatSettingsService } from './vat-settings.service';
import { InvoiceLineItem } from './invoice.entity';

export interface QuoteInput { leaseId: string; validUntil: string; lines: unknown; notes?: string }

const SELECT = `
  SELECT q.id, q.number, q.status, q.lease_id AS "leaseId",
         q.issue_date::text AS "issueDate", q.valid_until::text AS "validUntil",
         q.line_items AS lines, q.subtotal::float8 AS subtotal, q.tax::float8 AS tax, q.total::float8 AS total,
         q.notes, q.invoice_id AS "invoiceId", i.number AS "invoiceNumber",
         q.sent_at AS "sentAt", q.decided_at AS "decidedAt", q.created_at AS "createdAt",
         tu.name AS "tenantName", u.label AS "unitLabel", p.name AS "propertyName",
         (COALESCE(q.tenant_id, l.tenant_id) IS NOT NULL AND tu.email IS NOT NULL) AS "canEmail",
         (q.status = 'sent' AND q.valid_until < $X::date) AS expired
    FROM quotes q
    LEFT JOIN invoices i ON i.id = q.invoice_id
    LEFT JOIN leases l ON l.id = q.lease_id
    LEFT JOIN units u ON u.id = l.unit_id
    LEFT JOIN properties p ON p.id = u.property_id
    LEFT JOIN users tu ON tu.id = COALESCE(q.tenant_id, l.tenant_id)`;

/**
 * Quotes: a price agreed before the work. Draft → sent → accepted / declined,
 * and an accepted (or sent) quote converts into a once-off invoice in one step.
 * Nothing here touches the ledger; the invoice it becomes does.
 */
@Injectable()
export class QuotesService {
  constructor(
    private readonly tenant: TenantContextService,
    private readonly invoices: InvoiceService,
    private readonly vatSettings: VatSettingsService,
    private readonly notifications: NotificationsService,
    @Inject(TAX_PROFILE) private readonly tax: TaxProfile,
  ) {}

  async list(f: { status?: string; q?: string; limit?: number; offset?: number }) {
    const today = saToday();
    const args: unknown[] = [today];
    const where: string[] = [];
    if (f.status === 'expired') where.push(`q.status = 'sent' AND q.valid_until < $1::date`);
    else if (f.status === 'sent') where.push(`q.status = 'sent' AND q.valid_until >= $1::date`);
    else if (['draft', 'accepted', 'declined', 'invoiced'].includes(String(f.status))) { args.push(f.status); where.push(`q.status = $${args.length}`); }
    const term = String(f.q ?? '').trim().slice(0, 80);
    if (term) {
      args.push(`%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
      const n = args.length;
      where.push(`(q.number ILIKE $${n} OR tu.name ILIKE $${n} OR u.label ILIKE $${n} OR p.name ILIKE $${n})`);
    }
    const limit = Math.min(Math.max(Number(f.limit) || 50, 1), 200);
    const offset = Math.max(Number(f.offset) || 0, 0);
    const body = `${SELECT.replace(/\$X/g, '$1')} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
    const m = this.tenant.getManager();
    const [rows, [{ n }]] = await Promise.all([
      m.query(`${body} ORDER BY q.created_at DESC LIMIT ${limit} OFFSET ${offset}`, args),
      m.query(`SELECT COUNT(*)::int AS n FROM (${body}) x`, args),
    ]);
    return { rows, total: n, limit, offset };
  }

  async get(id: string) {
    const [row] = await this.tenant.getManager().query(`${SELECT.replace(/\$X/g, '$2')} WHERE q.id = $1`, [id, saToday()]);
    if (!row) throw new NotFoundException('Quote not found');
    return row;
  }

  /** Check and price the lines; VAT only for a registered agency. */
  private async price(input: QuoteInput, leaseId: string) {
    const checked = checkOnceOffLines(input?.lines);
    if ('error' in checked) throw new BadRequestException(checked.error);
    // A reading on a quote is priced now and captured only when the quote is
    // converted: until then the tenant has not agreed to be billed for it.
    const lines = await this.invoices.priceReadings(checked.lines, leaseId);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input?.validUntil ?? '')) || Number.isNaN(Date.parse(`${input.validUntil}T00:00:00Z`))) {
      throw new BadRequestException('Choose the date the quote is valid until.');
    }
    if (input.validUntil < saToday()) throw new BadRequestException('"Valid until" cannot be before today.');
    const wantsVat = lines.some((l) => l.vatType === 'standard');
    const vat = wantsVat ? await this.vatSettings.get() : null;
    if (wantsVat && !vat?.registered) {
      throw new BadRequestException('VAT can only be charged once your agency is VAT-registered (Settings → VAT).');
    }
    return buildOnceOffInvoice(lines, wantsVat ? this.tax : null, { vatNumber: vat?.number });
  }

  private async lease(leaseId: string): Promise<{ id: string; tenantId: string | null }> {
    const [l] = await this.tenant.getManager().query(
      `SELECT id, tenant_id AS "tenantId" FROM leases WHERE id = $1 AND deleted_at IS NULL`, [leaseId],
    );
    if (!l) throw new NotFoundException('Lease not found');
    return l;
  }

  async create(input: QuoteInput) {
    const lease = await this.lease(input?.leaseId);
    const priced = await this.price(input, lease.id);
    const vendorId = this.tenant.vendorId ?? '';
    const number = await nextQuoteNumber(this.tenant.getManager(), vendorId);
    const [row] = await this.tenant.getManager().query(
      `INSERT INTO quotes (vendor_id, number, lease_id, tenant_id, status, issue_date, valid_until, line_items, subtotal, tax, total, notes, created_by)
       VALUES ($1, $2, $3, $4, 'draft', $5, $6, $7::jsonb, $8, $9, $10, $11, $12)
       RETURNING id, number`,
      [vendorId, number, lease.id, lease.tenantId, saToday(), input.validUntil, JSON.stringify(priced.lineItems),
        priced.subtotal, priced.taxTotal, priced.total, cleanNotes(input.notes), this.tenant.get()?.userId ?? null],
    );
    return row;
  }

  /** A draft can be changed freely; once sent, the tenant has seen it — make a new one. */
  async update(id: string, input: QuoteInput) {
    const q = await this.get(id);
    if (q.status !== 'draft') throw new BadRequestException('Only a draft quote can be changed. Copy it into a new quote instead.');
    const lease = await this.lease(input?.leaseId ?? q.leaseId);
    const priced = await this.price(input, lease.id);
    await this.tenant.getManager().query(
      `UPDATE quotes SET lease_id = $2, tenant_id = $3, valid_until = $4, line_items = $5::jsonb,
              subtotal = $6, tax = $7, total = $8, notes = $9, updated_at = now()
        WHERE id = $1`,
      [id, lease.id, lease.tenantId, input.validUntil, JSON.stringify(priced.lineItems), priced.subtotal, priced.taxTotal, priced.total, cleanNotes(input.notes)],
    );
    return { id, number: q.number };
  }

  /** Mark sent, and email the tenant the quote with its PDF when they have an email. */
  async send(id: string): Promise<{ emailed: boolean }> {
    const q = await this.get(id);
    if (!['draft', 'sent'].includes(q.status)) throw new BadRequestException('This quote has already been decided.');
    const [l] = await this.tenant.getManager().query(
      `SELECT COALESCE(q.tenant_id, l.tenant_id) AS "tenantId" FROM quotes q LEFT JOIN leases l ON l.id = q.lease_id WHERE q.id = $1`, [id],
    );
    await this.tenant.getManager().query(
      `UPDATE quotes SET status = 'sent', sent_at = now(), updated_at = now() WHERE id = $1`, [id],
    );
    if (!q.canEmail || !l?.tenantId) return { emailed: false };
    const lines = (typeof q.lines === 'string' ? JSON.parse(q.lines) : q.lines) as InvoiceLineItem[];
    await this.notifications.enqueue({
      vendorId: this.tenant.vendorId ?? '',
      userId: l.tenantId,
      template: 'QUOTE_SENT',
      channels: ['email'],
      payload: {
        number: q.number, amount: Number(q.total).toFixed(2), currency: 'ZAR', validUntil: q.validUntil, issuedOn: q.issueDate,
        lines, unitLabel: q.unitLabel ?? '', propertyName: q.propertyName ?? '',
        // The notifications processor attaches this quote's PDF.
        quoteId: q.id,
      },
    });
    return { emailed: true };
  }

  async decide(id: string, outcome: 'accepted' | 'declined') {
    const q = await this.get(id);
    if (!['draft', 'sent', 'accepted', 'declined'].includes(q.status)) throw new BadRequestException('This quote has already been invoiced.');
    await this.tenant.getManager().query(
      `UPDATE quotes SET status = $2, decided_at = now(), updated_at = now() WHERE id = $1`, [id, outcome],
    );
    return { id, status: outcome };
  }

  /**
   * Issue the quote as a once-off invoice: same lines, same prices, numbered
   * and emailed like any invoice. One way: the quote records the invoice and
   * cannot be converted twice.
   */
  async convert(id: string, dueDate: string) {
    const q = await this.get(id);
    if (q.status === 'invoiced') throw new BadRequestException(`Already invoiced as ${q.invoiceNumber ?? 'an invoice'}.`);
    if (q.status === 'declined') throw new BadRequestException('A declined quote cannot be invoiced. Mark it accepted first if the tenant changed their mind.');
    const lines = ((typeof q.lines === 'string' ? JSON.parse(q.lines) : q.lines) as InvoiceLineItem[])
      .filter((l) => l.kind !== 'tax')
      .map((l) => ({ itemCode: l.itemCode, description: l.description, quantity: Number(l.quantity ?? 1), rate: Number(l.rate ?? l.amount), vatType: l.vatType ?? 'none', ...(l.reading ? { reading: l.reading } : {}) }));
    const inv = await this.invoices.createOnceOff({ leaseId: q.leaseId, dueDate, lines });
    await this.tenant.getManager().query(
      `UPDATE quotes SET status = 'invoiced', invoice_id = $2, decided_at = COALESCE(decided_at, now()), updated_at = now() WHERE id = $1`,
      [id, inv.id],
    );
    return { invoiceId: inv.id, invoiceNumber: inv.number, emailed: !!inv.tenantId };
  }

  async remove(id: string) {
    const q = await this.get(id);
    if (q.status !== 'draft') throw new BadRequestException('Only a draft can be deleted; mark a sent quote declined instead.');
    await this.tenant.getManager().query(`DELETE FROM quotes WHERE id = $1`, [id]);
    return { deleted: true };
  }
}

function cleanNotes(n: unknown): string | null {
  const s = String(n ?? '').trim().slice(0, 2000);
  return s || null;
}
