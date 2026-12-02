import { EntityManager } from 'typeorm';
import { PJS_FONT_FACES } from '@common/pdf/fonts';
import { mergeBranding } from '@modules/branding/branding.types';
import { dateLabel, zar } from '@modules/notifications/templates';
import { invoicePalette } from './invoice-document';
import { BillTo, readBillTo } from './bill-to';

/**
 * A tenant's account statement for a lease: balance brought forward, every
 * invoice, payment and credit note in the period, a running balance, and the
 * closing balance. What a commercial tenant's accounts department reconciles
 * against.
 */
export interface StatementEntry { date: string; kind: 'invoice' | 'payment' | 'credit'; ref: string; description: string; amount: number }
export interface StatementLine extends StatementEntry { balance: number }

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Running balance over entries (invoices +, payments and credits −). Pure. */
export function buildStatement(opening: number, entries: StatementEntry[]): { lines: StatementLine[]; closing: number; invoiced: number; received: number; credited: number } {
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date) || order(a.kind) - order(b.kind));
  let bal = round2(opening);
  let invoiced = 0, received = 0, credited = 0;
  const lines = sorted.map((e) => {
    bal = round2(bal + e.amount);
    if (e.kind === 'invoice') invoiced += e.amount; else if (e.kind === 'payment') received -= e.amount; else credited -= e.amount;
    return { ...e, balance: bal };
  });
  return { lines, closing: bal, invoiced: round2(invoiced), received: round2(received), credited: round2(credited) };
}
const order = (k: StatementEntry['kind']) => (k === 'invoice' ? 0 : k === 'credit' ? 1 : 2);

export interface StatementDocument {
  from: string; to: string; opening: number;
  lines: StatementLine[]; closing: number; invoiced: number; received: number; credited: number;
  tenant: { name?: string; email?: string; billTo: BillTo | null };
  where: { unitLabel?: string; propertyName?: string };
  agency: { name: string; legalName?: string; address?: string; vatNumber?: string; phone?: string; email?: string; brand: string; accent: string };
}

/** Everything is read by date in South Africa; `from`/`to` are inclusive YYYY-MM-DD. */
export async function loadStatement(m: EntityManager, leaseId: string, from: string, to: string): Promise<StatementDocument | null> {
  const [l] = await m.query(
    `SELECT l.bill_to AS "billTo", tu.name AS "tenantName", tu.email AS "tenantEmail", u.label AS "unitLabel", p.name AS "propertyName",
            v.name AS "agencyName", v.config->'branding' AS branding, v.config->'vat' AS vat
       FROM leases l JOIN units u ON u.id = l.unit_id JOIN properties p ON p.id = u.property_id
       JOIN vendors v ON v.id = l.vendor_id LEFT JOIN users tu ON tu.id = l.tenant_id
      WHERE l.id = $1`, [leaseId],
  );
  if (!l) return null;
  const day = (col: string) => `(${col} AT TIME ZONE 'Africa/Johannesburg')::date`;
  const entries: Array<StatementEntry & { before: boolean }> = await m.query(
    `SELECT * FROM (
       SELECT ${day('i.created_at')}::text AS date, 'invoice' AS kind, COALESCE(i.number, '') AS ref,
              CASE WHEN i.kind = 'monthly' THEN 'Rent ' || i.period ELSE COALESCE(i.line_items->0->>'description', 'Invoice') END AS description,
              i.total::float8 AS amount
         FROM invoices i WHERE i.lease_id = $1 AND i.status <> 'draft'
       UNION ALL
       SELECT ${day('COALESCE(pay.received_at, pay.created_at)')}::text, 'payment', COALESCE(i.number, ''),
              'Payment received' || CASE WHEN pay.method = 'cash' THEN ' (cash)' ELSE '' END,
              -SUM((a->>'amount')::numeric)::float8
         FROM payments pay
         CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(pay.allocation) = 'array' THEN pay.allocation ELSE '[]'::jsonb END) a
         JOIN invoices i ON i.id = (a->>'invoiceId')::uuid
        WHERE pay.status = 'succeeded' AND i.lease_id = $1
        GROUP BY pay.id, pay.received_at, pay.created_at, pay.method, i.number
       UNION ALL
       SELECT ${day('cn.created_at')}::text, 'credit', cn.number, 'Credit note on ' || COALESCE(i.number, 'invoice') || ': ' || cn.reason,
              -cn.total::float8
         FROM credit_notes cn JOIN invoices i ON i.id = cn.invoice_id WHERE i.lease_id = $1
     ) x WHERE date <= $2`,
    [leaseId, to],
  );
  const opening = round2(entries.filter((e) => e.date < from).reduce((s, e) => s + Number(e.amount), 0));
  const inPeriod = entries.filter((e) => e.date >= from).map(({ before: _b, ...e }) => ({ ...e, amount: Number(e.amount) }));
  const built = buildStatement(opening, inPeriod);
  const raw = typeof l.branding === 'string' ? JSON.parse(l.branding) : l.branding;
  const b = mergeBranding({ name: l.agencyName, ...(raw ?? {}) });
  const vat = (typeof l.vat === 'string' ? JSON.parse(l.vat) : l.vat) ?? {};
  return {
    from, to, opening, ...built,
    tenant: { name: l.tenantName ?? undefined, email: l.tenantEmail ?? undefined, billTo: readBillTo(l.billTo) },
    where: { unitLabel: l.unitLabel ?? undefined, propertyName: l.propertyName ?? undefined },
    agency: {
      name: b.name, legalName: vat.legalName || undefined, address: vat.address || b.contact?.address,
      vatNumber: vat.registered ? vat.number : undefined, phone: b.contact?.phone, email: b.contact?.email,
      brand: b.colors?.brand ?? '#0F6E56', accent: b.colors?.accent ?? '#C9A227',
    },
  };
}

const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const br = (v: string) => esc(v).replace(/\n/g, '<br>');

export function renderStatementHtml(d: StatementDocument): string {
  const c = invoicePalette(d.agency.brand, d.agency.accent);
  const bt = d.tenant.billTo;
  const to = [`<b>${esc(bt?.name || d.tenant.name || '')}</b>`, bt?.vatNumber ? `VAT no. ${esc(bt.vatNumber)}` : '',
    bt?.address ? br(bt.address) : esc(d.where.unitLabel ?? '')].filter(Boolean).join('<br>');
  const from = [d.agency.legalName ? `<b>${esc(d.agency.legalName)}</b>` : '', d.agency.address ? br(d.agency.address) : '',
    d.agency.vatNumber ? `VAT no. ${esc(d.agency.vatNumber)}` : '', [d.agency.email, d.agency.phone].filter(Boolean).map(esc).join(' · ')].filter(Boolean).join('<br>');
  const amt = (n: number) => (n < 0 ? `(${zar(-n)})` : zar(n));
  const rows = d.lines.map((l) => `<tr><td>${esc(dateLabel(l.date))}</td><td>${esc(l.ref)}</td><td>${esc(l.description)}</td>`
    + `<td class="r">${l.amount > 0 ? zar(l.amount) : ''}</td><td class="r">${l.amount < 0 ? zar(-l.amount) : ''}</td><td class="r b">${amt(l.balance)}</td></tr>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Statement — ${esc(d.tenant.name ?? '')} — ${esc(d.agency.name)}</title>
<style>
${PJS_FONT_FACES}
:root{--brand:${c.brand};--text:${c.text};--deep:${c.deep};--accent:${c.accent};--ink:#16211C;--body:#45524B;--muted:#7D8A83;--line:#E3EAE6}
*{box-sizing:border-box;margin:0;padding:0}
@page{size:A4;margin:12mm 0}
body{font-family:PJS,'Noto Sans CJK SC',system-ui,sans-serif;color:var(--ink);background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:210mm;margin:0 auto;padding:0 15mm 10mm}
.band{height:5px;margin:0 -15mm;background:linear-gradient(90deg,var(--deep) 0 58%,var(--brand) 58% 88%,var(--accent) 88%)}
.head{display:flex;justify-content:space-between;gap:8mm;padding-top:10mm}
.name{font-weight:800;font-size:19px}
.addr{margin-top:6px;font-size:9.5px;line-height:1.55;color:var(--body)}
h1{font-size:24px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--deep);text-align:right}
.meta{margin-top:8px;font-size:10px;text-align:right;color:var(--body)}
.parties{margin-top:7mm;display:grid;grid-template-columns:1fr 1fr;gap:6mm;padding:4mm 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line);font-size:10.5px;line-height:1.55;color:var(--body)}
.lbl{font-size:8.5px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);margin-bottom:4px}
.sum{margin-top:6mm;display:grid;grid-template-columns:repeat(5,1fr);gap:3mm}
.sum div{border:1px solid var(--line);border-radius:8px;padding:3mm}
.sum b{display:block;font-size:13px;margin-top:2px;font-variant-numeric:tabular-nums}
.sum .due{background:var(--deep);color:#fff;border-color:var(--deep)}.sum .due .lbl{color:rgba(255,255,255,.7)}
table{width:100%;border-collapse:collapse;margin-top:7mm;font-size:10px}
th{font-size:8.5px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);text-align:left;padding:0 4px 6px;border-bottom:1.5px solid var(--ink)}
td{padding:6px 4px;border-bottom:1px solid var(--line);color:var(--body);vertical-align:top}
.r{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.b{font-weight:700;color:var(--ink)}
tr{break-inside:avoid}
</style></head><body><div class="page">
<div class="band"></div>
<div class="head">
  <div><div class="name">${esc(d.agency.name)}</div><p class="addr">${from}</p></div>
  <div><h1>Statement</h1><div class="meta">${esc(dateLabel(d.from))} – ${esc(dateLabel(d.to))}</div></div>
</div>
<div class="parties"><div><div class="lbl">Account</div>${to}</div><div><div class="lbl">Property</div>${esc([d.where.propertyName, d.where.unitLabel].filter(Boolean).join(', '))}</div></div>
<div class="sum">
  <div><div class="lbl">Brought forward</div><b>${amt(d.opening)}</b></div>
  <div><div class="lbl">Invoiced</div><b>${zar(d.invoiced)}</b></div>
  <div><div class="lbl">Received</div><b>${zar(d.received)}</b></div>
  <div><div class="lbl">Credited</div><b>${zar(d.credited)}</b></div>
  <div class="due"><div class="lbl">${d.closing < 0 ? 'In credit' : 'Balance due'}</div><b>${zar(Math.abs(d.closing))}</b></div>
</div>
<table><thead><tr><th>Date</th><th>Ref</th><th>Description</th><th class="r">Debit</th><th class="r">Credit</th><th class="r">Balance</th></tr></thead>
<tbody><tr><td>${esc(dateLabel(d.from))}</td><td></td><td>Balance brought forward</td><td></td><td></td><td class="r b">${amt(d.opening)}</td></tr>${rows}</tbody></table>
</div></body></html>`;
}
