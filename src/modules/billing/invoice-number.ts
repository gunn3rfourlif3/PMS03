import { EntityManager } from 'typeorm';

/**
 * Sequential invoice numbers: `MM-2026-000412`.
 *
 * Gapless per agency per year. The counter row is incremented with
 * INSERT … ON CONFLICT DO UPDATE, which locks it until the surrounding
 * transaction ends — so two invoices issued at once queue for the next number,
 * and an invoice that rolls back gives its number back. Always call this inside
 * the transaction that saves the invoice.
 */

/** "Midnight Masquerade" → "MM"; one word → its first three letters; else "INV". */
export function defaultInvoicePrefix(name: string): string {
  const words = String(name ?? '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const p = words.length >= 2 ? words.slice(0, 3).map((w) => w[0]).join('') : (words[0] ?? '').slice(0, 3);
  return p.length >= 2 ? p : 'INV';
}

export function formatInvoiceNumber(prefix: string, year: number, seq: number): string {
  return `${prefix}-${year}-${String(seq).padStart(6, '0')}`;
}

/** The calendar year in South Africa (UTC+2, no daylight saving). */
export function saYear(at: Date = new Date()): number {
  return new Date(at.getTime() + 2 * 3600 * 1000).getUTCFullYear();
}

/** `INV0000213`: one sequence for the agency's life, as many accounting packages number. */
export function formatContinuousNumber(prefix: string, seq: number): string {
  return `${prefix}${String(seq).padStart(7, '0')}`;
}

export async function nextInvoiceNumber(manager: EntityManager, vendorId: string, at: Date = new Date()): Promise<string> {
  const prefix = await invoicePrefix(manager, vendorId);
  const [f] = await manager.query(`SELECT config->'invoicing'->>'numberFormat' AS format FROM vendors WHERE id = $1`, [vendorId]);
  if (f?.format === 'continuous') {
    // Year 0 holds the never-restarting counter (set by Settings → "next number").
    const [row] = await manager.query(
      `INSERT INTO invoice_counters (vendor_id, year, last) VALUES ($1, 0, 1)
       ON CONFLICT (vendor_id, year) DO UPDATE SET last = invoice_counters.last + 1, updated_at = now()
       RETURNING last`,
      [vendorId],
    );
    return formatContinuousNumber(prefix, Number(row.last));
  }
  const year = saYear(at);
  const [row] = await manager.query(
    `INSERT INTO invoice_counters (vendor_id, year, last) VALUES ($1, $2, 1)
     ON CONFLICT (vendor_id, year) DO UPDATE SET last = invoice_counters.last + 1, updated_at = now()
     RETURNING last`,
    [vendorId, year],
  );
  return formatInvoiceNumber(prefix, year, Number(row.last));
}

/**
 * The agency's prefix. Set by the migration for agencies that existed then; an
 * agency created later gets one derived from its name on its first invoice,
 * stored so that renaming the agency never changes it.
 */
export async function invoicePrefix(manager: EntityManager, vendorId: string): Promise<string> {
  const [v] = await manager.query(
    `SELECT name, config->'invoicing'->>'numberPrefix' AS prefix FROM vendors WHERE id = $1`,
    [vendorId],
  );
  if (v?.prefix) return String(v.prefix);
  const prefix = defaultInvoicePrefix(v?.name ?? '');
  await manager.query(
    `UPDATE vendors
        SET config = jsonb_set(COALESCE(config, '{}'::jsonb), '{invoicing}',
              COALESCE(config->'invoicing', '{}'::jsonb) || jsonb_build_object('numberPrefix', $2::text))
      WHERE id = $1`,
    [vendorId, prefix],
  );
  return prefix;
}

/**
 * Quote numbers: `MM-Q-2026-000012`. Same prefix as the agency's invoices, its
 * own counter (quote_counters), so quoting never uses up invoice numbers.
 */
export async function nextQuoteNumber(manager: EntityManager, vendorId: string, at: Date = new Date()): Promise<string> {
  const prefix = await invoicePrefix(manager, vendorId);
  const year = saYear(at);
  const [row] = await manager.query(
    `INSERT INTO quote_counters (vendor_id, year, last) VALUES ($1, $2, 1)
     ON CONFLICT (vendor_id, year) DO UPDATE SET last = quote_counters.last + 1, updated_at = now()
     RETURNING last`,
    [vendorId, year],
  );
  return `${prefix}-Q-${year}-${String(row.last).padStart(6, '0')}`;
}

/** Next receipt number, `<PREFIX>-R-<YEAR>-<000001>`; gapless like the others. */
export async function nextReceiptNumber(manager: EntityManager, vendorId: string, at: Date = new Date()): Promise<string> {
  const prefix = await invoicePrefix(manager, vendorId);
  const year = saYear(at);
  const [row] = await manager.query(
    `INSERT INTO receipt_counters (vendor_id, year, last) VALUES ($1, $2, 1)
     ON CONFLICT (vendor_id, year) DO UPDATE SET last = receipt_counters.last + 1, updated_at = now()
     RETURNING last`,
    [vendorId, year],
  );
  return `${prefix}-R-${year}-${String(row.last).padStart(6, '0')}`;
}

/** Next credit note number, `<PREFIX>-CN-<YEAR>-<000001>`; gapless like the others. */
export async function nextCreditNoteNumber(manager: EntityManager, vendorId: string, at: Date = new Date()): Promise<string> {
  const prefix = await invoicePrefix(manager, vendorId);
  const year = saYear(at);
  const [row] = await manager.query(
    `INSERT INTO credit_note_counters (vendor_id, year, last) VALUES ($1, $2, 1)
     ON CONFLICT (vendor_id, year) DO UPDATE SET last = credit_note_counters.last + 1, updated_at = now()
     RETURNING last`,
    [vendorId, year],
  );
  return `${prefix}-CN-${year}-${String(row.last).padStart(6, '0')}`;
}
