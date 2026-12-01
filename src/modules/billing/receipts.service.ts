import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '@common/tenancy/tenant-context.service';
import { NotificationsService } from '@modules/notifications/notifications.service';
import { nextReceiptNumber } from './invoice-number';
import { saToday } from './invoice.service';

export type ReceiptMethod = 'cash' | 'eft' | 'card' | 'other';
const METHODS: ReceiptMethod[] = ['cash', 'eft', 'card', 'other'];

export interface ManualReceiptInput {
  leaseId?: string | null;
  receivedFrom?: string;
  amount: unknown;
  method?: string;
  receivedOn?: string;
  reference?: string;
  description?: string;
}

const SELECT = `
  SELECT r.id, r.number, r.payment_id AS "paymentId", r.lease_id AS "leaseId",
         r.received_from AS "receivedFrom", r.amount::float8 AS amount, r.method,
         r.received_on::text AS "receivedOn", r.reference, r.description,
         r.emailed_at AS "emailedAt", r.created_at AS "createdAt",
         u.label AS "unitLabel", p.name AS "propertyName",
         (r.tenant_id IS NOT NULL AND tu.email IS NOT NULL) AS "canEmail"
    FROM receipts r
    LEFT JOIN leases l ON l.id = r.lease_id
    LEFT JOIN units u ON u.id = l.unit_id
    LEFT JOIN properties p ON p.id = u.property_id
    LEFT JOIN users tu ON tu.id = r.tenant_id`;

/** The reference staff typed when recording, not the random id stored when they typed none. */
export function paymentReference(gatewayRef: string | null | undefined): string | null {
  const ref = String(gatewayRef ?? '').replace(/^manual:/, '').trim();
  if (!ref || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref)) return null;
  return ref.slice(0, 120);
}

/** Validate a hand-made receipt. Pure, so it is unit-tested. */
export function checkManualReceipt(input: ManualReceiptInput, today: string): {
  receivedFrom: string; amount: number; method: ReceiptMethod; receivedOn: string; reference: string | null; description: string | null;
} {
  const amount = Number(input?.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException('Enter an amount above zero.');
  if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) throw new BadRequestException('Amount can have at most 2 decimals.');
  if (amount > 100_000_000) throw new BadRequestException('That amount is too large.');
  const method = (METHODS as string[]).includes(String(input?.method)) ? (input.method as ReceiptMethod) : 'cash';
  const receivedOn = String(input?.receivedOn ?? '').trim() || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedOn) || Number.isNaN(new Date(receivedOn).getTime())) throw new BadRequestException('"Received on" is not a date.');
  if (receivedOn > today) throw new BadRequestException('"Received on" cannot be in the future.');
  const receivedFrom = String(input?.receivedFrom ?? '').trim().slice(0, 200);
  const reference = String(input?.reference ?? '').trim().slice(0, 120) || null;
  const description = String(input?.description ?? '').trim().slice(0, 500) || null;
  return { receivedFrom, amount: Math.round(amount * 100) / 100, method, receivedOn, reference, description };
}

/**
 * Receipts for money received. From a recorded payment (once per payment), or
 * by hand for money with no payment in the system. A hand-made receipt is a
 * document only: it posts nothing and settles no invoice — Record payment does
 * that.
 */
@Injectable()
export class ReceiptsService {
  constructor(
    private readonly tenant: TenantContextService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(f: { q?: string; limit?: number; offset?: number }) {
    const args: unknown[] = [];
    const where: string[] = [];
    const term = String(f.q ?? '').trim().slice(0, 80);
    if (term) {
      args.push(`%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
      where.push(`(r.number ILIKE $1 OR r.received_from ILIKE $1 OR u.label ILIKE $1 OR p.name ILIKE $1 OR r.reference ILIKE $1)`);
    }
    const limit = Math.min(Math.max(Number(f.limit) || 50, 1), 200);
    const offset = Math.max(Number(f.offset) || 0, 0);
    const body = `${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
    const m = this.tenant.getManager();
    const [rows, [{ n }]] = await Promise.all([
      m.query(`${body} ORDER BY r.created_at DESC LIMIT ${limit} OFFSET ${offset}`, args),
      m.query(`SELECT COUNT(*)::int AS n FROM (${body}) x`, args),
    ]);
    return { rows, total: n, limit, offset };
  }

  /** Recorded payments that have no receipt yet, newest first. */
  async unreceipted(limit = 25) {
    const n = Math.min(Math.max(Number(limit) || 25, 1), 100);
    return this.tenant.getManager().query(
      `SELECT pay.id, pay.amount::float8 AS amount, pay.method,
              to_char(COALESCE(pay.received_at, pay.created_at) AT TIME ZONE 'Africa/Johannesburg', 'YYYY-MM-DD') AS "receivedOn",
              tu.name AS "tenantName", u.label AS "unitLabel", p.name AS "propertyName"
         FROM payments pay
         LEFT JOIN receipts r ON r.payment_id = pay.id
         LEFT JOIN LATERAL (SELECT (a->>'invoiceId')::uuid AS invoice_id FROM jsonb_array_elements(pay.allocation) a LIMIT 1) al ON true
         LEFT JOIN invoices i ON i.id = al.invoice_id
         LEFT JOIN leases l ON l.id = i.lease_id
         LEFT JOIN units u ON u.id = l.unit_id
         LEFT JOIN properties p ON p.id = u.property_id
         LEFT JOIN users tu ON tu.id = COALESCE(pay.tenant_id, l.tenant_id)
        WHERE pay.status = 'succeeded' AND r.id IS NULL
        ORDER BY COALESCE(pay.received_at, pay.created_at) DESC
        LIMIT ${n}`,
    );
  }

  async get(id: string) {
    const [row] = await this.tenant.getManager().query(`${SELECT} WHERE r.id = $1`, [id]);
    if (!row) throw new NotFoundException('Receipt not found');
    return row;
  }

  /** The receipt for a payment, made the first time it is asked for. */
  async fromPayment(paymentId: string): Promise<{ id: string; number: string; created: boolean }> {
    const m = this.tenant.getManager();
    const [existing] = await m.query(`SELECT id, number FROM receipts WHERE payment_id = $1`, [paymentId]);
    if (existing) return { ...existing, created: false };
    const [pay] = await m.query(
      `SELECT pay.id, pay.amount::float8 AS amount, pay.method, pay.status, pay.gateway_ref AS "gatewayRef",
              to_char(COALESCE(pay.received_at, pay.created_at) AT TIME ZONE 'Africa/Johannesburg', 'YYYY-MM-DD') AS "receivedOn",
              i.lease_id AS "leaseId", COALESCE(pay.tenant_id, l.tenant_id) AS "tenantId", tu.name AS "tenantName"
         FROM payments pay
         LEFT JOIN LATERAL (SELECT (a->>'invoiceId')::uuid AS invoice_id FROM jsonb_array_elements(pay.allocation) a LIMIT 1) al ON true
         LEFT JOIN invoices i ON i.id = al.invoice_id
         LEFT JOIN leases l ON l.id = i.lease_id
         LEFT JOIN users tu ON tu.id = COALESCE(pay.tenant_id, l.tenant_id)
        WHERE pay.id = $1`,
      [paymentId],
    );
    if (!pay) throw new NotFoundException('Payment not found');
    if (pay.status !== 'succeeded') throw new ConflictException('Only a received payment can be receipted.');
    const vendorId = this.tenant.vendorId ?? '';
    const number = await nextReceiptNumber(m, vendorId);
    const [row] = await m.query(
      `INSERT INTO receipts (vendor_id, number, payment_id, lease_id, tenant_id, received_from, amount, method, received_on, reference, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id, number`,
      [vendorId, number, pay.id, pay.leaseId, pay.tenantId, pay.tenantName || 'Tenant', pay.amount,
        (METHODS as string[]).includes(pay.method) ? pay.method : 'other', pay.receivedOn,
        paymentReference(pay.gatewayRef), this.tenant.get()?.userId ?? null],
    );
    return { ...row, created: true };
  }

  async createManual(input: ManualReceiptInput): Promise<{ id: string; number: string }> {
    const v = checkManualReceipt(input, saToday());
    const m = this.tenant.getManager();
    let leaseId: string | null = null;
    let tenantId: string | null = null;
    let tenantName: string | null = null;
    if (input?.leaseId) {
      const [l] = await m.query(
        `SELECT l.id, l.tenant_id AS "tenantId", tu.name AS "tenantName"
           FROM leases l LEFT JOIN users tu ON tu.id = l.tenant_id
          WHERE l.id = $1 AND l.deleted_at IS NULL`, [input.leaseId],
      );
      if (!l) throw new NotFoundException('Lease not found');
      ({ id: leaseId, tenantId, tenantName } = l);
    }
    const receivedFrom = v.receivedFrom || tenantName || '';
    if (!receivedFrom) throw new BadRequestException('Say who the money was received from.');
    const vendorId = this.tenant.vendorId ?? '';
    const number = await nextReceiptNumber(m, vendorId);
    const [row] = await m.query(
      `INSERT INTO receipts (vendor_id, number, lease_id, tenant_id, received_from, amount, method, received_on, reference, description, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id, number`,
      [vendorId, number, leaseId, tenantId, receivedFrom, v.amount, v.method, v.receivedOn, v.reference, v.description,
        this.tenant.get()?.userId ?? null],
    );
    return row;
  }

  /** Email the receipt (PDF attached) to the tenant on it, if there is one with an email. */
  async send(id: string): Promise<{ emailed: boolean }> {
    const r = await this.get(id);
    const [t] = await this.tenant.getManager().query(`SELECT tenant_id AS "tenantId" FROM receipts WHERE id = $1`, [id]);
    if (!r.canEmail || !t?.tenantId) return { emailed: false };
    await this.notifications.enqueue({
      vendorId: this.tenant.vendorId ?? '',
      userId: t.tenantId,
      template: 'RECEIPT_ISSUED',
      channels: ['email'],
      payload: {
        number: r.number, amount: Number(r.amount).toFixed(2), currency: 'ZAR', receivedOn: r.receivedOn,
        // The notifications processor attaches this receipt's PDF.
        receiptId: r.id,
      },
    });
    await this.tenant.getManager().query(`UPDATE receipts SET emailed_at = now() WHERE id = $1`, [id]);
    return { emailed: true };
  }
}
