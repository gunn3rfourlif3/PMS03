import { EntityManager } from 'typeorm';
import { PJS_FONT_FACES } from '@common/pdf/fonts';
import { mergeBranding } from '@modules/branding/branding.types';
import { dateLabel, zar } from '@modules/notifications/templates';
import { invoicePalette } from './invoice-document';

/**
 * A receipt as a document: one A4 page in the agency's colours, shared by the
 * back office's view and print, the PDF download and the emailed attachment.
 * Everything on it is read back from the stored receipt.
 */
export interface ReceiptDocument {
  id: string;
  number: string;
  receivedOn: string;
  issuedOn: string;
  receivedFrom: string;
  amount: number;
  method: string;
  reference?: string | null;
  description?: string | null;
  manual: boolean;
  invoices: string[];
  agency: { name: string; address?: string; phone?: string; email?: string; logoUrl?: string; brand: string; accent: string };
  where: { propertyName?: string; unitLabel?: string };
}

/** RLS-scoped: null if the receipt is not this agency's. */
export async function loadReceiptDocument(manager: EntityManager, receiptId: string): Promise<ReceiptDocument | null> {
  const [r] = await manager.query(
    `SELECT r.id, r.number, r.received_from AS "receivedFrom", r.amount::float8 AS amount, r.method,
            r.reference, r.description, r.payment_id AS "paymentId",
            r.received_on::text AS "receivedOn",
            to_char(r.created_at AT TIME ZONE 'Africa/Johannesburg', 'YYYY-MM-DD') AS "issuedOn",
            u.label AS "unitLabel", p.name AS "propertyName",
            v.name AS "agencyName", v.config->'branding' AS branding,
            COALESCE((SELECT array_agg(i.number ORDER BY i.number)
                        FROM payments pay
                        CROSS JOIN LATERAL jsonb_array_elements(pay.allocation) a
                        JOIN invoices i ON i.id = (a->>'invoiceId')::uuid
                       WHERE pay.id = r.payment_id AND i.number IS NOT NULL), '{}') AS invoices
       FROM receipts r
       JOIN vendors v ON v.id = r.vendor_id
       LEFT JOIN leases l ON l.id = r.lease_id
       LEFT JOIN units u ON u.id = l.unit_id
       LEFT JOIN properties p ON p.id = u.property_id
      WHERE r.id = $1`,
    [receiptId],
  );
  if (!r) return null;
  const raw = typeof r.branding === 'string' ? JSON.parse(r.branding) : r.branding;
  const b = mergeBranding({ name: r.agencyName, ...(raw ?? {}) });
  const logo = b.logo?.imageUrl && /^(https?:|data:image\/)/i.test(b.logo.imageUrl) ? b.logo.imageUrl : undefined;
  return {
    id: r.id,
    number: r.number,
    receivedOn: r.receivedOn,
    issuedOn: r.issuedOn,
    receivedFrom: r.receivedFrom,
    amount: Number(r.amount),
    method: r.method,
    reference: r.reference,
    description: r.description,
    manual: !r.paymentId,
    invoices: Array.isArray(r.invoices) ? r.invoices : [],
    agency: {
      name: b.name, address: b.contact?.address, phone: b.contact?.phone, email: b.contact?.email,
      logoUrl: logo, brand: b.colors?.brand ?? '#0F6E56', accent: b.colors?.accent ?? '#C9A227',
    },
    where: { propertyName: r.propertyName ?? undefined, unitLabel: r.unitLabel ?? undefined },
  };
}

const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export const METHOD_LABEL: Record<string, string> = { cash: 'Cash', eft: 'EFT / bank transfer', card: 'Card', other: 'Other' };

export function renderReceiptHtml(d: ReceiptDocument): string {
  const c = invoicePalette(d.agency.brand, d.agency.accent);
  const initials = (d.agency.name.match(/\b[A-Za-z0-9]/g) ?? ['•']).slice(0, 2).join('').toUpperCase();
  const where = d.where.unitLabel && d.where.propertyName && d.where.unitLabel.startsWith(d.where.propertyName)
    ? d.where.unitLabel : [d.where.propertyName, d.where.unitLabel].filter(Boolean).join(', ');
  const contact = [d.agency.email, d.agency.phone].filter(Boolean).map(esc).join(' · ');
  const forWhat = d.description?.trim()
    || (d.invoices.length ? `Payment against invoice${d.invoices.length > 1 ? 's' : ''} ${d.invoices.join(', ')}` : 'Payment received');
  const row = (k: string, v: string) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Receipt ${esc(d.number)} — ${esc(d.agency.name)}</title>
<style>
${PJS_FONT_FACES}
:root{--brand:${c.brand};--text:${c.text};--deep:${c.deep};--ondeep:${c.onDeep};--accent:${c.accent};
--ink:#16211C;--body:#45524B;--muted:#7D8A83;--line:#E3EAE6}
*{box-sizing:border-box;margin:0;padding:0}
@page{size:A4;margin:0}
body{font-family:PJS,'Noto Sans CJK SC',system-ui,sans-serif;color:var(--ink);background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:210mm;min-height:297mm;margin:0 auto;padding:0 15mm;display:flex;flex-direction:column}
.band{height:5px;margin:0 -15mm;background:linear-gradient(90deg,var(--deep) 0 58%,var(--brand) 58% 88%,var(--accent) 88%)}
.head{display:flex;justify-content:space-between;align-items:flex-start;gap:8mm;padding-top:12mm}
.brandrow{display:flex;gap:12px;align-items:center}
.mono{width:46px;height:46px;border-radius:12px;background:var(--deep);display:grid;place-items:center;color:var(--ondeep);font-weight:800;font-size:20px}
.logo{max-height:46px;max-width:60mm;display:block}
.name{font-weight:800;font-size:19px;letter-spacing:-.02em}
.addr{margin-top:8px;font-size:9.5px;line-height:1.55;color:var(--body);max-width:70mm}
.doc{text-align:right}
.doc h1{font-size:26px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--deep);line-height:1}
.meta{margin-top:9px;display:grid;grid-template-columns:auto auto;gap:3px 14px;justify-content:end;font-size:10px}
.meta dt{color:var(--muted)}.meta dd{font-weight:600;font-variant-numeric:tabular-nums}
.paid{margin-top:10mm;border-radius:12px;background:var(--deep);color:#fff;display:flex;justify-content:space-between;align-items:center;gap:6mm;padding:7mm}
.lbl{font-size:8.5px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:rgba(255,255,255,.62);margin-bottom:6px}
.big{font-size:34px;font-weight:800;letter-spacing:-.03em;color:var(--ondeep);font-variant-numeric:tabular-nums;line-height:1}
.from{font-size:14px;font-weight:700}
.from small{display:block;font-size:10.5px;font-weight:500;color:rgba(255,255,255,.75);margin-top:3px}
table{width:100%;border-collapse:collapse;margin-top:9mm;font-size:11px}
th{width:42mm;text-align:left;font-size:8.5px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);padding:10px 0;border-bottom:1px solid var(--line);vertical-align:top}
td{padding:9px 0;border-bottom:1px solid var(--line);color:var(--ink);font-weight:600}
.note{margin-top:7mm;font-size:9.5px;line-height:1.6;color:var(--muted)}
.foot{margin-top:auto;padding:8mm 0 10mm;border-top:1px solid var(--line);display:flex;justify-content:space-between;font-size:9px;color:var(--muted)}
.thanks{font-size:13px;font-weight:700;color:var(--text);margin-top:9mm}
</style></head><body><div class="page">
<div class="band"></div>
<div class="head">
  <div>
    <div class="brandrow">${d.agency.logoUrl ? `<img class="logo" src="${esc(d.agency.logoUrl)}" alt="">` : `<div class="mono">${esc(initials)}</div>`}
      <div class="name">${esc(d.agency.name)}</div></div>
    ${d.agency.address ? `<div class="addr">${esc(d.agency.address)}</div>` : ''}
  </div>
  <div class="doc"><h1>Receipt</h1>
    <dl class="meta"><dt>Receipt no.</dt><dd>${esc(d.number)}</dd><dt>Received</dt><dd>${esc(dateLabel(d.receivedOn))}</dd><dt>Issued</dt><dd>${esc(dateLabel(d.issuedOn))}</dd></dl>
  </div>
</div>
<div class="paid">
  <div><div class="lbl">Received from</div><div class="from">${esc(d.receivedFrom)}${where ? `<small>${esc(where)}</small>` : ''}</div></div>
  <div style="text-align:right"><div class="lbl">Amount received</div><div class="big">${zar(d.amount)}</div></div>
</div>
<table>
  ${row('For', esc(forWhat))}
  ${row('Payment method', esc(METHOD_LABEL[d.method] ?? d.method))}
  ${d.reference ? row('Reference', esc(d.reference)) : ''}
</table>
<p class="thanks">Thank you.</p>
${d.manual ? '' : '<p class="note">This receipt confirms money received. Any balance still owing appears on your next invoice or statement.</p>'}
<div class="foot"><span>${esc(d.agency.name)}${contact ? ` · ${contact}` : ''}</span><span>${esc(d.number)}</span></div>
</div></body></html>`;
}
