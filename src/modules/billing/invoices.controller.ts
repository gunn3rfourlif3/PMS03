import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { JwtAuthGuard } from '@modules/auth/jwt-auth.guard';
import { RolesGuard } from '@modules/auth/roles.guard';
import { Roles } from '@modules/auth/roles.decorator';
import { TenantContextService } from '@common/tenancy/tenant-context.service';
import { invoiceOutstanding } from '@common/database/invoice-outstanding';
import { htmlToPdf } from '@common/pdf/html-to-pdf';
import { InvoiceService, CreateOnceOffInput } from './invoice.service';
import { loadInvoiceDocument, renderInvoiceHtml } from './invoice-document';
import { UtilitiesService } from '@modules/utilities/utilities.service';
import { normaliseBillTo, readBillTo } from './bill-to';
import { CreditNotesService } from './credit-notes.service';
import { loadStatement, renderStatementHtml } from './lease-statement';
import { NotificationsService } from '@modules/notifications/notifications.service';

/**
 * The agency's tenant invoices: the list, a once-off invoice, the document
 * (HTML for the print view, PDF for download) and resending it to the tenant.
 * Staff area: Billing (staff/permissions.ts).
 */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('vendor_owner', 'property_manager')
@Controller('invoices')
export class InvoicesController {
  constructor(
    private readonly invoices: InvoiceService,
    private readonly tenant: TenantContextService,
    private readonly utilities: UtilitiesService,
    private readonly creditNotes: CreditNotesService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Default period: the last three months to today (SA dates). */
  private statementRange(from?: string, to?: string): { from: string; to: string } {
    const today = new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);
    const d = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : '');
    const t = d(to) || today;
    const f = d(from) || (() => { const x = new Date(`${t}T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() - 3); x.setUTCDate(1); return x.toISOString().slice(0, 10); })();
    if (f > t) throw new BadRequestException('"From" must be on or before "to".');
    return { from: f, to: t };
  }

  @Get()
  async list(
    @Query('kind') kind?: string,
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('limit') limitRaw?: string,
    @Query('offset') offsetRaw?: string,
  ) {
    const limit = Math.min(Math.max(Number(limitRaw) || 50, 1), 200);
    const offset = Math.max(Number(offsetRaw) || 0, 0);
    const where: string[] = [];
    const args: unknown[] = [];
    if (kind === 'monthly' || kind === 'once_off') { args.push(kind); where.push(`i.kind = $${args.length}`); }
    if (status === 'open') where.push(`i.status IN ('issued', 'partly_paid', 'overdue')`);
    else if (status === 'paid' || status === 'void') { args.push(status); where.push(`i.status = $${args.length}`); }
    const term = String(q ?? '').trim().slice(0, 80);
    if (term) {
      args.push(`%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
      const n = args.length;
      where.push(`(i.number ILIKE $${n} OR tu.name ILIKE $${n} OR u.label ILIKE $${n} OR p.name ILIKE $${n})`);
    }
    const from = `
        FROM invoices i
        LEFT JOIN leases l ON l.id = i.lease_id
        LEFT JOIN units u ON u.id = l.unit_id
        LEFT JOIN properties p ON p.id = u.property_id
        LEFT JOIN users tu ON tu.id = COALESCE(i.tenant_id, l.tenant_id)
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
    const m = this.tenant.getManager();
    const [rows, [{ n }]] = await Promise.all([
      m.query(
        `SELECT i.id, i.number, i.kind, i.period, i.status, i.total::float8 AS total,
                i.due_date::text AS "dueDate",
                to_char(i.created_at AT TIME ZONE 'Africa/Johannesburg', 'YYYY-MM-DD') AS "issuedOn",
                ${invoiceOutstanding('i')}::float8 AS outstanding,
                (i.line_items->0->>'description') AS "firstLine",
                jsonb_array_length(i.line_items) AS "lineCount",
                tu.name AS "tenantName", u.label AS "unitLabel", p.name AS "propertyName",
                (COALESCE(i.tenant_id, l.tenant_id) IS NOT NULL) AS "hasTenant"
         ${from}
         ORDER BY i.created_at DESC, i.number DESC
         LIMIT ${limit} OFFSET ${offset}`,
        args,
      ),
      m.query(`SELECT COUNT(*)::int AS n ${from}`, args),
    ]);
    return { rows, total: n, limit, offset };
  }

  /**
   * Leases to invoice, for the New invoice form's search: unit, property or
   * tenant name. Ended leases too — damage is usually found at move-out.
   * Declared before ':id' routes so 'lease-options' is never read as an id.
   */
  /**
   * Who a lease's invoices are addressed to, when not just the tenant: a
   * company's registered name, address and VAT number (bill-to.ts). Copied
   * onto each invoice at issue, so editing it never changes an issued one.
   */
  @Get('lease-billing/:leaseId')
  async leaseBilling(@Param('leaseId', ParseUUIDPipe) leaseId: string) {
    const [l] = await this.tenant.getManager().query(
      `SELECT l.id, l.bill_to AS "billTo", tu.name AS "tenantName", u.label AS "unitLabel", p.name AS "propertyName",
              COALESCE((u.attributes->>'commercial')::boolean, (p.attributes->>'commercial')::boolean, false) AS commercial
         FROM leases l
         JOIN units u ON u.id = l.unit_id
         JOIN properties p ON p.id = u.property_id
         LEFT JOIN users tu ON tu.id = l.tenant_id
        WHERE l.id = $1 AND l.deleted_at IS NULL`, [leaseId],
    );
    if (!l) throw new NotFoundException('Lease not found');
    return { ...l, billTo: readBillTo(l.billTo) };
  }

  @Put('lease-billing/:leaseId')
  async setLeaseBilling(@Param('leaseId', ParseUUIDPipe) leaseId: string, @Body() body: unknown) {
    const billTo = normaliseBillTo(body);
    const rows = await this.tenant.getManager().query(
      `UPDATE leases SET bill_to = $2::jsonb, updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
      [leaseId, billTo ? JSON.stringify(billTo) : null],
    );
    if (!rows.length) throw new NotFoundException('Lease not found');
    return { billTo };
  }

  /**
   * Active leases in commercial buildings with no billing address. Their rent
   * invoices carry VAT, so once over R5,000 they fall short of a full tax
   * invoice until the address (and the tenant's VAT number, if registered) is in.
   */
  @Get('billing-gaps')
  billingGaps() {
    return this.tenant.getManager().query(
      `SELECT l.id AS "leaseId", u.label AS "unitLabel", p.name AS "propertyName", tu.name AS "tenantName",
              l.rent_amount::float8 AS rent
         FROM leases l
         JOIN units u ON u.id = l.unit_id
         JOIN properties p ON p.id = u.property_id
         LEFT JOIN users tu ON tu.id = l.tenant_id
        WHERE l.deleted_at IS NULL AND l.status = 'active'
          AND COALESCE((u.attributes->>'commercial')::boolean, (p.attributes->>'commercial')::boolean, false)
          AND COALESCE(l.bill_to->>'address', '') = ''
          AND EXISTS (SELECT 1 FROM vendors v WHERE v.id = l.vendor_id AND (v.config->'vat'->>'registered')::boolean IS TRUE)
        ORDER BY u.label
        LIMIT 200`,
    );
  }

  /** A tenant's account statement for one lease (lease-statement.ts). */
  @Get('lease-statement/:leaseId')
  async statement(@Param('leaseId', ParseUUIDPipe) leaseId: string, @Query('from') from?: string, @Query('to') to?: string) {
    const r = this.statementRange(from, to);
    const doc = await loadStatement(this.tenant.getManager(), leaseId, r.from, r.to);
    if (!doc) throw new NotFoundException('Lease not found');
    return doc;
  }

  @Get('lease-statement/:leaseId/html')
  async statementHtml(@Param('leaseId', ParseUUIDPipe) leaseId: string, @Query('from') from: string, @Query('to') to: string, @Res() res: Response) {
    const r = this.statementRange(from, to);
    const doc = await loadStatement(this.tenant.getManager(), leaseId, r.from, r.to);
    if (!doc) throw new NotFoundException('Lease not found');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderStatementHtml(doc));
  }

  @Get('lease-statement/:leaseId/pdf')
  async statementPdf(@Param('leaseId', ParseUUIDPipe) leaseId: string, @Query('from') from: string, @Query('to') to: string, @Res() res: Response) {
    const r = this.statementRange(from, to);
    const doc = await loadStatement(this.tenant.getManager(), leaseId, r.from, r.to);
    if (!doc) throw new NotFoundException('Lease not found');
    const pdf = await htmlToPdf(renderStatementHtml(doc));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="statement-${r.to}.pdf"`);
    res.send(pdf);
  }

  @Post('lease-statement/:leaseId/email')
  async statementEmail(@Param('leaseId', ParseUUIDPipe) leaseId: string, @Body() body: { from?: string; to?: string }) {
    const r = this.statementRange(body?.from, body?.to);
    const [l] = await this.tenant.getManager().query(
      `SELECT l.tenant_id AS "tenantId", tu.email FROM leases l LEFT JOIN users tu ON tu.id = l.tenant_id WHERE l.id = $1`, [leaseId],
    );
    if (!l) throw new NotFoundException('Lease not found');
    if (!l.tenantId || !l.email) return { emailed: false };
    const doc = await loadStatement(this.tenant.getManager(), leaseId, r.from, r.to);
    await this.notifications.enqueue({
      vendorId: this.tenant.vendorId ?? '', userId: l.tenantId, template: 'STATEMENT', channels: ['email'],
      payload: { from: r.from, to: r.to, closing: Number(doc?.closing ?? 0).toFixed(2), currency: 'ZAR', statement: { leaseId, from: r.from, to: r.to } },
    });
    return { emailed: true };
  }

  @Get('lease-options')
  leaseOptions(@Query('q') q?: string) {
    const term = String(q ?? '').trim().slice(0, 80);
    const args: unknown[] = [];
    let filter = '';
    if (term) {
      args.push(`%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
      filter = `AND (u.label ILIKE $1 OR p.name ILIKE $1 OR tu.name ILIKE $1 OR tu.email ILIKE $1)`;
    }
    return this.tenant.getManager().query(
      `SELECT l.id, l.status, l.start_date::text AS "startDate", l.end_date::text AS "endDate",
              u.label AS "unitLabel", p.name AS "propertyName", tu.name AS "tenantName",
              (l.tenant_id IS NOT NULL AND tu.email IS NOT NULL) AS "canEmail",
              COALESCE(l.bill_to->>'address', '') <> '' AS "hasBillAddress",
              l.bill_to->>'name' AS "billToName"
         FROM leases l
         JOIN units u ON u.id = l.unit_id
         JOIN properties p ON p.id = u.property_id
         LEFT JOIN users tu ON tu.id = l.tenant_id
        WHERE l.deleted_at IS NULL ${filter}
        ORDER BY (l.status = 'active') DESC, u.label
        LIMIT 20`,
      args,
    );
  }

  /** Email a tenant a reminder of everything they owe (Reports → Arrears by tenant). */
  @Post('remind-arrears/:tenantId')
  remindArrears(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    return this.invoices.remindArrears(tenantId);
  }

  /**
   * The meters on a lease's unit with their last reading, for capturing a
   * reading on a new invoice or quote. Billing area, so staff who invoice do
   * not also need the Utilities switch.
   */
  @Get('lease-meters/:leaseId')
  leaseMeters(@Param('leaseId', ParseUUIDPipe) leaseId: string) {
    return this.tenant.getManager().query(
      `SELECT m.id, m.kind, m.label, m.serial, m.metered, m.unit_of_measure AS uom, m.multiplier::float8 AS multiplier,
              last.reading_date AS "lastDate", last.reading AS "lastReading", last.tariff_rate AS "lastTariff",
              last.cost AS "lastCost", (last.invoice_id IS NULL AND last.reading_date IS NOT NULL) AS "lastUnbilled"
         FROM leases l
         JOIN utility_meters m ON m.unit_id = l.unit_id AND m.status = 'active' AND m.deleted_at IS NULL
         LEFT JOIN LATERAL (
           SELECT r.reading_date::text AS reading_date, r.reading::float8 AS reading, r.tariff_rate::float8 AS tariff_rate,
                  r.cost::float8 AS cost, r.invoice_id
             FROM utility_readings r
            WHERE r.meter_id = m.id AND r.deleted_at IS NULL
            ORDER BY r.reading_date DESC LIMIT 1) last ON true
        WHERE l.id = $1
        ORDER BY m.kind`,
      [leaseId],
    );
  }

  /**
   * Add a meter to a lease's unit from the invoice / quote form, so a reading
   * can be taken there and then. Same rules as Utilities → add meter.
   */
  @Post('lease-meters/:leaseId')
  async addLeaseMeter(@Param('leaseId', ParseUUIDPipe) leaseId: string, @Body() body: { kind?: string; label?: string; serial?: string }) {
    const kinds = ['electricity', 'water', 'gas', 'sewerage', 'refuse'];
    if (!kinds.includes(String(body?.kind))) throw new BadRequestException('Choose what the meter measures.');
    const [lease] = await this.tenant.getManager().query(`SELECT unit_id AS "unitId" FROM leases WHERE id = $1 AND deleted_at IS NULL`, [leaseId]);
    if (!lease) throw new NotFoundException('Lease not found');
    const m = await this.utilities.createMeter({
      unitId: lease.unitId, kind: body.kind as any,
      label: String(body?.label ?? '').trim().slice(0, 60) || undefined,
      serial: String(body?.serial ?? '').trim().slice(0, 60) || undefined,
    });
    return { id: m.id };
  }

  /** A once-off invoice. Issued at once: posted, numbered and emailed. */
  @Post()
  async create(@Body() body: CreateOnceOffInput) {
    const inv = await this.invoices.createOnceOff(body);
    return { id: inv.id, number: inv.number, total: Number(inv.total), emailed: !!inv.tenantId };
  }

  @Get(':id/html')
  async html(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const doc = await loadInvoiceDocument(this.tenant.getManager(), id);
    if (!doc) throw new NotFoundException('Invoice not found');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderInvoiceHtml(doc));
  }

  /**
   * Staff are about to print or hand it over. The first time, the document is
   * the original; after that every copy says "Copy" (the view refetches).
   */
  @Post(':id/delivered')
  async delivered(@Param('id', ParseUUIDPipe) id: string) {
    return { original: await this.invoices.markDelivered(id) };
  }

  @Get(':id/credit-notes')
  creditNotesFor(@Param('id', ParseUUIDPipe) id: string) { return this.creditNotes.listForInvoice(id); }

  /** Reduce or cancel an issued invoice. The only way to; invoices are never edited. */
  @Post(':id/credit-notes')
  credit(@Param('id', ParseUUIDPipe) id: string, @Body() body: { amount?: number; reason?: string; email?: boolean }) {
    return this.creditNotes.create(id, body ?? {});
  }

  @Get(':id/pdf')
  async pdf(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const original = await this.invoices.markDelivered(id);
    const doc = await loadInvoiceDocument(this.tenant.getManager(), id);
    if (!doc) throw new NotFoundException('Invoice not found');
    if (original) doc.copy = false;
    const pdf = await htmlToPdf(renderInvoiceHtml(doc));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${(doc.number || 'invoice').replace(/[^A-Za-z0-9-]/g, '')}.pdf"`);
    res.send(pdf);
  }

  @Post(':id/resend')
  resend(@Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.resend(id);
  }
}
