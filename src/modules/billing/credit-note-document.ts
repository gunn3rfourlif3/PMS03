import { EntityManager } from 'typeorm';
import { PJS_FONT_FACES } from '@common/pdf/fonts';
import { mergeBranding } from '@modules/branding/branding.types';
import { dateLabel, zar } from '@modules/notifications/templates';
import { invoicePalette } from './invoice-document';
import { BillTo, readBillTo } from './bill-to';

/**
 * A credit note as a document. Carries what SARS asks of one: the words
 * "Credit note", its number and date, the supplier's name, address and VAT
 * number, the recipient's, the tax invoice it corrects, the amounts with VAT,
 * and the reason.
 */
export interface CreditNoteDocument {
  number: string;
  issuedOn: string;
  reason: string;
  subtotal: number;
  tax: number;
  total: number;
  copy: boolean;
  invoice: { number: string; issuedOn: string };
  agency: { name: string; legalName?: string; address?: string; vatNumber?: string; phone?: string; email?: string; logoUrl?: string; brand: string; accent: string };
  recipient: { tenantName?: string; billTo: BillTo | null; unitLabel?: string };
}

export async function loadCreditNoteDocument(manager: EntityManager, id: string): Promise<CreditNoteDocument | null> {
  const [r] = await manager.query(
    `SELECT cn.number, cn.reason, cn.subtotal::float8 AS subtotal, cn.tax::float8 AS tax, cn.total::float8 AS total,
            cn.bill_to AS "billTo", cn.delivered_at AS "deliveredAt",
            to_char(cn.created_at AT TIME ZONE 'Africa/Johannesburg', 'YYYY-MM-DD') AS "issuedOn",
            i.number AS "invoiceNumber", to_char(i.created_at AT TIME ZONE 'Africa/Johannesburg', 'YYYY-MM-DD') AS "invoiceOn",
            (SELECT li->>'vatNumber' FROM jsonb_array_elements(i.line_items) li WHERE li->>'kind' = 'tax' LIMIT 1) AS "invoiceVat",
            u.label AS "unitLabel", tu.name AS "tenantName",
            v.name AS "agencyName", v.config->'branding' AS branding, v.config->'vat' AS vat
       FROM credit_notes cn
       JOIN invoices i ON i.id = cn.invoice_id
       JOIN vendors v ON v.id = cn.vendor_id
       LEFT JOIN leases l ON l.id = cn.lease_id
       LEFT JOIN units u ON u.id = l.unit_id
       LEFT JOIN users tu ON tu.id = COALESCE(cn.tenant_id, l.tenant_id)
      WHERE cn.id = $1`,
    [id],
  );
  if (!r) return null;
  const raw = typeof r.branding === 'string' ? JSON.parse(r.branding) : r.branding;
  const b = mergeBranding({ name: r.agencyName, ...(raw ?? {}) });
  const vat = (typeof r.vat === 'string' ? JSON.parse(r.vat) : r.vat) ?? {};
  const logo = b.logo?.imageUrl && /^(https?:|data:image\/)/i.test(b.logo.imageUrl) ? b.logo.imageUrl : undefined;
  return {
    number: r.number, issuedOn: r.issuedOn, reason: r.reason,
    subtotal: Number(r.subtotal), tax: Number(r.tax), total: Number(r.total),
    copy: !!r.deliveredAt,
    invoice: { number: r.invoiceNumber ?? '', issuedOn: r.invoiceOn },
    agency: {
      name: b.name, legalName: vat.legalName || undefined, address: vat.address || b.contact?.address,
      vatNumber: r.invoiceVat || vat.number || undefined, phone: b.contact?.phone, email: b.contact?.email,
      logoUrl: logo, brand: b.colors?.brand ?? '#0F6E56', accent: b.colors?.accent ?? '#C9A227',
    },
    recipient: { tenantName: r.tenantName ?? undefined, billTo: readBillTo(r.billTo), unitLabel: r.unitLabel ?? undefined },
  };
}

const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const br = (v: string) => esc(v).replace(/\n/g, '<br>');

export function renderCreditNoteHtml(d: CreditNoteDocument): string {
  const c = invoicePalette(d.agency.brand, d.agency.accent);
  const initials = (d.agency.name.match(/\b[A-Za-z0-9]/g) ?? ['•']).slice(0, 2).join('').toUpperCase();
  const bt = d.recipient.billTo;
  const to = [
    `<b>${esc(bt?.name || d.recipient.tenantName || '')}</b>`,
    bt?.name && d.recipient.tenantName && bt.name !== d.recipient.tenantName ? `Attn: ${esc(d.recipient.tenantName)}` : '',
    bt?.vatNumber ? `VAT no. ${esc(bt.vatNumber)}` : '',
    bt?.address ? br(bt.address) : esc(d.recipient.unitLabel ?? ''),
  ].filter(Boolean).join('<br>');
  const from = [
    d.agency.legalName ? `<b>${esc(d.agency.legalName)}</b>` : '',
    d.agency.address ? br(d.agency.address) : '',
    d.agency.vatNumber ? `VAT no. ${esc(d.agency.vatNumber)}` : '',
    [d.agency.email, d.agency.phone].filter(Boolean).map(esc).join(' · '),
  ].filter(Boolean).join('<br>');
  const title = d.copy ? 'Copy credit note' : 'Credit note';

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${esc(title)} ${esc(d.number)} — ${esc(d.agency.name)}</title>
<style>
${PJS_FONT_FACES}
:root{--brand:${c.brand};--text:${c.text};--deep:${c.deep};--accent:${c.accent};--ink:#16211C;--body:#45524B;--muted:#7D8A83;--line:#E3EAE6}
*{box-sizing:border-box;margin:0;padding:0}
@page{size:A4;margin:0}
body{font-family:PJS,'Noto Sans CJK SC',system-ui,sans-serif;color:var(--ink);background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:210mm;min-height:297mm;margin:0 auto;padding:0 15mm;display:flex;flex-direction:column}
.band{height:5px;margin:0 -15mm;background:linear-gradient(90deg,var(--deep) 0 58%,var(--brand) 58% 88%,var(--accent) 88%)}
.head{display:flex;justify-content:space-between;align-items:flex-start;gap:8mm;padding-top:12mm}
.brandrow{display:flex;gap:12px;align-items:center}
.mono{width:46px;height:46px;border-radius:12px;background:var(--deep);display:grid;place-items:center;color:#fff;font-weight:800;font-size:20px}
.logo{max-height:46px;max-width:60mm;display:block}
.name{font-weight:800;font-size:19px;letter-spacing:-.02em}
.addr{margin-top:8px;font-size:9.5px;line-height:1.55;color:var(--body);max-width:80mm}
.doc{text-align:right}
.doc h1{font-size:24px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--deep);line-height:1}
.meta{margin-top:9px;display:grid;grid-template-columns:auto auto;gap:3px 14px;justify-content:end;font-size:10px}
.meta dt{color:var(--muted)}.meta dd{font-weight:600}
.parties{margin-top:9mm;display:grid;grid-template-columns:1fr 1fr;gap:6mm;padding:5mm 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.lbl{font-size:8.5px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);margin-bottom:5px}
.party p{font-size:10.5px;line-height:1.55;color:var(--body)}
.party b{color:var(--ink)}
.reason{margin-top:8mm;font-size:11px;line-height:1.6}
.totals{margin-left:auto;width:80mm;margin-top:8mm;font-size:11px}
.totals div{display:flex;justify-content:space-between;padding:5px 0;color:var(--body);font-variant-numeric:tabular-nums}
.totals .grand{margin-top:4px;padding-top:9px;border-top:1.5px solid var(--ink);color:var(--ink);font-weight:800;font-size:15px}
.foot{margin-top:auto;padding:8mm 0 10mm;border-top:1px solid var(--line);display:flex;justify-content:space-between;font-size:9px;color:var(--muted)}
</style></head><body><div class="page">
<div class="band"></div>
<div class="head">
  <div>
    <div class="brandrow">${d.agency.logoUrl ? `<img class="logo" src="${esc(d.agency.logoUrl)}" alt="">` : `<div class="mono">${esc(initials)}</div>`}<div class="name">${esc(d.agency.name)}</div></div>
    <p class="addr">${from}</p>
  </div>
  <div class="doc"><h1>${esc(title)}</h1>
    <dl class="meta"><dt>Credit note no.</dt><dd>${esc(d.number)}</dd><dt>Date</dt><dd>${esc(dateLabel(d.issuedOn))}</dd>
      <dt>Against tax invoice</dt><dd>${esc(d.invoice.number)}</dd><dt>Invoice date</dt><dd>${esc(dateLabel(d.invoice.issuedOn))}</dd></dl>
  </div>
</div>
<div class="parties">
  <div class="party"><div class="lbl">Credited to</div><p>${to}</p></div>
  <div class="party"><div class="lbl">Property</div><p>${esc(d.recipient.unitLabel ?? '')}</p></div>
</div>
<div class="reason"><div class="lbl">Reason</div>${esc(d.reason)}</div>
<div class="totals">
  <div><span>Amount excluding VAT</span><span>${zar(d.subtotal)}</span></div>
  <div><span>VAT</span><span>${zar(d.tax)}</span></div>
  <div class="grand"><span>Total credit</span><span>${zar(d.total)}</span></div>
</div>
<div class="foot"><span>${esc(d.agency.name)}</span><span>${esc(d.number)}</span></div>
</div></body></html>`;
}
