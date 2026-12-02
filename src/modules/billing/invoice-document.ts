import { EntityManager } from 'typeorm';
import { invoiceOutstanding, OWING_INVOICE_STATUSES } from '@common/database/invoice-outstanding';
import { PJS_FONT_FACES } from '@common/pdf/fonts';
import { payerReference } from '@providers/payment/stitch-refs';
import { mergeBranding } from '@modules/branding/branding.types';
import { dateLabel, periodLabel, zar } from '@modules/notifications/templates';
import { InvoiceKind, InvoiceLineItem } from './invoice.entity';
import { BankingSettings, normaliseBanking } from './vat-settings.service';
import { BillTo, readBillTo } from './bill-to';

/**
 * The invoice as a document: an A4 page in the agency's colours, the same
 * HTML for the back office's print view, the PDF download and the PDF attached
 * to the tenant's email. Layout approved 2026-11-25
 * (docs/LOCARE_TENANT_INVOICE_DOCUMENT.md).
 *
 * Everything on it is read back from the stored invoice, so the document can
 * never disagree with what was posted to the ledger.
 */
export interface InvoiceDocument {
  id: string;
  number: string;
  kind: InvoiceKind;
  period: string;
  issuedOn: string;
  dueDate: string;
  status: string;
  total: number;
  lines: InvoiceLineItem[];
  outstanding: number;
  otherOwing: number;
  reference: string;
  agency: { name: string; address?: string; phone?: string; email?: string; logoUrl?: string; brand: string; accent: string };
  tenant: { name?: string; email?: string };
  where: { propertyName?: string; unitLabel?: string; leaseStart?: string; leaseEnd?: string };
  banking: BankingSettings | null;
  /** 'quote' renders a quotation: no amount-due panel, no payment block. */
  docType?: 'invoice' | 'quote';
  validUntil?: string;
  notes?: string | null;
  /** Company addressee (name, address, VAT no.) — the invoice's snapshot, or the lease's for a quote. */
  billTo?: BillTo | null;
  /** Registered name and address from Settings → VAT, printed on a tax invoice. */
  legal?: { name?: string; address?: string };
  /** Already delivered once: this document is a reprint and says "Copy". */
  copy?: boolean;
  /** Credit notes against it, for the panel under the totals. */
  credits?: Array<{ number: string; total: number }>;
}

function readLegal(raw: unknown): { name?: string; address?: string } {
  const v = (typeof raw === 'string' ? (() => { try { return JSON.parse(raw); } catch { return null; } })() : raw) as any;
  return { ...(v?.legalName ? { name: String(v.legalName) } : {}), ...(v?.address ? { address: String(v.address) } : {}) };
}

/** Load one invoice for its document. RLS-scoped: null if not this agency's. */
export async function loadInvoiceDocument(manager: EntityManager, invoiceId: string): Promise<InvoiceDocument | null> {
  const [r] = await manager.query(
    `SELECT i.id, i.number, i.kind, i.period, i.status, i.total::float8 AS total, i.line_items AS lines,
            i.due_date::text AS "dueDate",
            to_char(i.created_at AT TIME ZONE 'Africa/Johannesburg', 'YYYY-MM-DD') AS "issuedOn",
            ${invoiceOutstanding('i')}::float8 AS outstanding,
            COALESCE((SELECT SUM(${invoiceOutstanding('o')})
                        FROM invoices o
                       WHERE o.lease_id = i.lease_id AND o.id <> i.id
                         AND o.status IN ${OWING_INVOICE_STATUSES}), 0)::float8 AS "otherOwing",
            l.start_date::text AS "leaseStart", l.end_date::text AS "leaseEnd",
            u.label AS "unitLabel", p.name AS "propertyName",
            tu.name AS "tenantName", tu.email AS "tenantEmail",
            v.name AS "agencyName", v.config->'branding' AS branding, v.config->'banking' AS banking,
            v.config->'vat' AS vat, i.bill_to AS "billTo", i.delivered_at AS "deliveredAt",
            COALESCE((SELECT json_agg(json_build_object('number', cn.number, 'total', cn.total::float8) ORDER BY cn.created_at)
                        FROM credit_notes cn WHERE cn.invoice_id = i.id), '[]') AS credits
       FROM invoices i
       JOIN vendors v ON v.id = i.vendor_id
       LEFT JOIN leases l ON l.id = i.lease_id
       LEFT JOIN units u ON u.id = l.unit_id
       LEFT JOIN properties p ON p.id = u.property_id
       LEFT JOIN users tu ON tu.id = COALESCE(i.tenant_id, l.tenant_id)
      WHERE i.id = $1`,
    [invoiceId],
  );
  if (!r) return null;
  const raw = typeof r.branding === 'string' ? JSON.parse(r.branding) : r.branding;
  const b = mergeBranding({ name: r.agencyName, ...(raw ?? {}) });
  const logo = b.logo?.imageUrl && /^(https?:|data:image\/)/i.test(b.logo.imageUrl) ? b.logo.imageUrl : undefined;
  const lines = (typeof r.lines === 'string' ? JSON.parse(r.lines) : r.lines) ?? [];
  return {
    id: r.id,
    number: r.number ?? '',
    kind: r.kind === 'once_off' ? 'once_off' : 'monthly',
    period: r.period,
    issuedOn: r.issuedOn,
    dueDate: r.dueDate,
    status: r.status,
    total: Number(r.total),
    lines,
    outstanding: Math.max(0, round2(Number(r.outstanding))),
    otherOwing: Math.max(0, round2(Number(r.otherOwing))),
    reference: payerReference(r.id),
    agency: {
      name: b.name, address: b.contact?.address, phone: b.contact?.phone, email: b.contact?.email,
      logoUrl: logo, brand: b.colors?.brand ?? '#0F6E56', accent: b.colors?.accent ?? '#C9A227',
    },
    tenant: { name: r.tenantName ?? undefined, email: r.tenantEmail ?? undefined },
    where: { propertyName: r.propertyName ?? undefined, unitLabel: r.unitLabel ?? undefined, leaseStart: r.leaseStart ?? undefined, leaseEnd: r.leaseEnd ?? undefined },
    banking: normaliseBanking(r.banking),
    billTo: readBillTo(r.billTo),
    legal: readLegal(r.vat),
    copy: !!r.deliveredAt,
    credits: (typeof r.credits === 'string' ? JSON.parse(r.credits) : r.credits) ?? [],
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

// ---- colour: the agency's brand on white paper ----
type RGB = [number, number, number];
function hex(h: string): RGB | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(h ?? '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const toHex = (c: RGB) => '#' + c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
function lum(c: RGB): number {
  const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}
const contrast = (a: RGB, b: RGB) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

/** Brand, deep panel, and a text-safe brand — so a luminous brand still reads on white. */
export function invoicePalette(brandHex: string, accentHex: string) {
  const brand = hex(brandHex) ?? [15, 110, 86];
  const accent = hex(accentHex) ?? [201, 162, 39];
  const white: RGB = [255, 255, 255];
  const deep = mix(brand, [10, 18, 16], 0.84);
  let text = brand;
  for (let i = 0; i < 12 && contrast(text, white) < 4.5; i++) text = mix(text, [0, 0, 0], 0.15);
  const onDeep = contrast(brand, deep) >= 4.5 ? brand : white;
  const onAccent = contrast([0, 0, 0], accent) >= contrast(white, accent) ? deep : white;
  return { brand: toHex(brand), deep: toHex(deep), text: toHex(text), onDeep: toHex(onDeep), accent: toHex(accent), onAccent: toHex(onAccent) };
}

const spellPeriods = (s: string) => s.replace(/\b\d{4}-\d{2}\b/g, (m) => periodLabel(m));

/** The "Billed to" block: the company addressee when the lease has one, else the tenant. */
function billedTo(d: InvoiceDocument, where: string): string {
  const bt = d.billTo;
  const name = bt?.name || d.tenant.name;
  const parts: string[] = [];
  if (name) parts.push(`<b>${esc(name)}</b>`);
  if (bt?.name && d.tenant.name && d.tenant.name !== bt.name) parts.push(`Attn: ${esc(d.tenant.name)}`);
  if (bt?.vatNumber) parts.push(`VAT no. ${esc(bt.vatNumber)}`);
  if (bt?.address) parts.push(esc(bt.address).replace(/\n/g, '<br>'));
  else if (where) parts.push(esc(where));
  if (d.tenant.email) parts.push(esc(d.tenant.email));
  return parts.join('<br>');
}

export function renderInvoiceHtml(d: InvoiceDocument): string {
  const c = invoicePalette(d.agency.brand, d.agency.accent);
  const tax = d.lines.find((l) => l.kind === 'tax');
  const charges = d.lines.filter((l) => l.kind !== 'tax');
  const subtotal = round2(charges.reduce((s, l) => s + Number(l.amount), 0));
  const quote = d.docType === 'quote';
  const title = (d.copy && !quote ? 'Copy ' : '') + (quote ? 'Quotation' : tax ? (d.copy ? 'tax invoice' : 'Tax invoice') : (d.copy ? 'invoice' : 'Invoice'));
  const sub = quote ? 'Quote' : d.kind === 'monthly' ? `Rent · ${periodLabel(d.period)}` : 'Once-off';
  const pct = /(\d+(?:\.\d+)?)\s*%/.exec(tax?.description ?? '')?.[1] ?? '15';
  const initials = (d.agency.name.match(/\b[A-Za-z0-9]/g) ?? ['•']).slice(0, 2).join('').toUpperCase();
  const where = d.where.unitLabel && d.where.propertyName && d.where.unitLabel.startsWith(d.where.propertyName)
    ? d.where.unitLabel : [d.where.propertyName, d.where.unitLabel].filter(Boolean).join(', ');
  const credited = round2((d.credits ?? []).reduce((t, c) => t + Number(c.total), 0));
  const paidAmount = round2(Math.max(0, d.total - d.outstanding - credited));
  const stamp = d.status === 'void' ? (credited > 0 ? 'Credited' : 'Void') : d.outstanding <= 0 ? 'Paid' : `Due ${dateLabel(d.dueDate)}`;
  const contact = [d.agency.email, d.agency.phone].filter(Boolean).map(esc).join(' · ');
  const bank = d.banking;

  // Item / Description · Qty · Rate · VAT · Net amount. Rent and utility lines
  // carry an amount only: one of it, at that rate, taxed as the invoice was.
  const vatLabel = (l: InvoiceLineItem): string => {
    switch (l.vatType) {
      case 'standard': return `${pct}%`;
      case 'zero': return '0%';
      case 'exempt': return 'Exempt';
      case 'none': return '—';
      default: return tax ? `${pct}%` : '—';
    }
  };
  const qtyLabel = (q: number) => (Number.isInteger(q) ? String(q) : String(Number(q.toFixed(3))));
  // Disc % only when a line has one; Incl. total only on a tax invoice. VAT
  // per line is shown for reading; the invoice's VAT is the one tax line.
  const showDisc = charges.some((l) => Number(l.discountPct ?? 0) > 0);
  const showIncl = !!tax;
  const rateNum = Number(pct) / 100;
  const taxed = (l: InvoiceLineItem) => l.vatType === 'standard' || (l.vatType === undefined && !!tax && (l.vatable ?? true));
  const lineRows = charges.map((l) => {
    const label = spellPeriods(String(l.description));
    const qty = Number(l.quantity ?? 1);
    const rate = Number(l.rate ?? l.amount);
    const incl = round2(Number(l.amount) * (1 + (taxed(l) ? rateNum : 0)));
    return `<tr><td class="d">${l.itemCode ? `<span class="ic">${esc(l.itemCode)}</span>` : ''}<b>${esc(label)}</b></td>`
      + `<td class="r n">${esc(qtyLabel(qty))}</td><td class="r n">${zar(rate)}</td>`
      + (showDisc ? `<td class="r n">${Number(l.discountPct ?? 0) > 0 ? `${Number(l.discountPct).toFixed(2)}%` : '—'}</td>` : '')
      + `<td class="r n">${esc(vatLabel(l))}</td>`
      + `<td class="r">${zar(l.amount)}</td>`
      + (showIncl ? `<td class="r">${zar(incl)}</td>` : '')
      + `</tr>`;
  }).join('');

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${esc(title)} ${esc(d.number)} — ${esc(d.agency.name)}</title>
<style>
${PJS_FONT_FACES}
:root{--brand:${c.brand};--text:${c.text};--deep:${c.deep};--ondeep:${c.onDeep};--accent:${c.accent};--onaccent:${c.onAccent};
--ink:#16211C;--body:#45524B;--muted:#7D8A83;--line:#E3EAE6;--paper:#F5F8F6}
*{box-sizing:border-box;margin:0;padding:0}
@page{size:A4;margin:0}
body{font-family:PJS,'Noto Sans CJK SC','WenQuanYi Zen Hei',system-ui,sans-serif;color:var(--ink);background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:210mm;min-height:297mm;margin:0 auto;background:#fff;position:relative;padding:0 15mm;display:flex;flex-direction:column}
.band{height:5px;margin:0 -15mm;background:linear-gradient(90deg,var(--deep) 0 58%,var(--brand) 58% 88%,var(--accent) 88%)}
.head{display:flex;justify-content:space-between;align-items:flex-start;gap:8mm;padding-top:12mm}
.brandrow{display:flex;gap:12px;align-items:center}
.mono{width:46px;height:46px;border-radius:12px;background:var(--deep);display:grid;place-items:center;color:var(--ondeep);font-weight:800;font-size:20px;flex:none}
.logo{max-height:46px;max-width:60mm;display:block}
.name{font-weight:800;font-size:19px;letter-spacing:-.02em;line-height:1.15}
.addr{margin-top:8px;font-size:9.5px;line-height:1.55;color:var(--body);max-width:70mm}
.doc{text-align:right;flex:none}
.doc h1{font-size:26px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--deep);line-height:1}
.doc .sub{margin-top:6px;font-size:9px;letter-spacing:.16em;text-transform:uppercase;color:var(--text);font-weight:800}
.meta{margin-top:9px;display:grid;grid-template-columns:auto auto;gap:3px 14px;justify-content:end;font-size:10px}
.meta dt{color:var(--muted);text-align:right}.meta dd{font-weight:600;text-align:right;font-variant-numeric:tabular-nums}
.parties{margin-top:9mm;display:grid;grid-template-columns:1fr 1fr 1fr;gap:6mm;padding:5mm 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.lbl{font-size:8.5px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);margin-bottom:5px}
.party p{font-size:10.5px;line-height:1.55;color:var(--body);word-break:break-word}
.party p b{color:var(--ink);font-weight:600}
.due{margin-top:7mm;border-radius:12px;background:var(--deep);color:#fff;display:grid;grid-template-columns:1.25fr 1fr 1fr;align-items:center;gap:4mm;padding:6mm 7mm}
.due .lbl{color:rgba(255,255,255,.62)}
.due .big{font-size:30px;font-weight:800;letter-spacing:-.03em;color:var(--ondeep);font-variant-numeric:tabular-nums;line-height:1}
.due .v{font-size:12.5px;font-weight:600}
.due .ref{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;font-weight:600;letter-spacing:.04em;background:rgba(255,255,255,.1);padding:4px 8px;border-radius:6px;display:inline-block}
.pill{display:inline-block;margin-top:7px;font-size:9px;font-weight:800;color:var(--onaccent);background:var(--accent);padding:3px 8px;border-radius:999px}
table{width:100%;border-collapse:collapse;margin-top:8mm;font-size:10.5px}
th{font-size:8.5px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);text-align:left;padding:0 0 7px;border-bottom:1.5px solid var(--ink)}
th.r,td.r{text-align:right}
td{padding:9px 0;border-bottom:1px solid var(--line);vertical-align:top;color:var(--body)}
td.d b{color:var(--ink);font-weight:600}
td.r{color:var(--ink);font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;padding-left:6mm}
td.r.n{font-weight:400;color:var(--body)}
th.n{padding-left:6mm}
.ic{display:block;font-size:8.5px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);margin-bottom:1px}
.notes{font-size:10px;line-height:1.55;color:var(--body);white-space:pre-wrap}
tr{break-inside:avoid}
.vt{font-style:normal;font-size:8px;font-weight:800;letter-spacing:.08em;color:var(--text);border:1px solid var(--line);border-radius:4px;padding:1px 4px;margin-left:6px;vertical-align:1px}
.totals{margin-left:auto;width:78mm;margin-top:4mm;font-size:10.5px;break-inside:avoid}
.totals div{display:flex;justify-content:space-between;padding:4px 0;color:var(--body);font-variant-numeric:tabular-nums}
.totals .note{font-size:9px;color:var(--muted);justify-content:flex-end;padding-top:0}
.totals .grand{margin-top:4px;padding-top:9px;border-top:1.5px solid var(--ink);color:var(--ink);font-weight:800;font-size:14px}
.lower{margin-top:8mm;display:grid;grid-template-columns:1fr 1.15fr;gap:6mm;break-inside:avoid}
.box{border:1px solid var(--line);border-radius:10px;padding:4.5mm 5mm;background:var(--paper)}
.box h3{font-size:8.5px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--deep);margin-bottom:8px}
.row{display:flex;justify-content:space-between;gap:8px;font-size:10px;padding:3px 0;color:var(--body);font-variant-numeric:tabular-nums}
.row.t{border-top:1px solid var(--line);margin-top:4px;padding-top:7px;color:var(--ink);font-weight:800}
.bank{display:grid;grid-template-columns:auto 1fr;gap:4px 10px;font-size:10px}
.bank dt{color:var(--muted)}.bank dd{color:var(--ink);font-weight:600;word-break:break-word}
.paynote{margin-top:8px;font-size:9.5px;line-height:1.5;color:var(--body)}
.paynote b{color:var(--text)}
.foot{margin-top:auto;padding:6mm 0 9mm;border-top:1px solid var(--line);display:flex;justify-content:space-between;align-items:flex-end;gap:6mm;font-size:8.5px;color:var(--muted);line-height:1.6}
.foot b{color:var(--ink);font-weight:600}
.spacer{height:8mm}
.void{position:absolute;top:110mm;left:0;right:0;text-align:center;font-size:90px;font-weight:800;letter-spacing:.2em;color:rgba(180,40,40,.12);transform:rotate(-18deg);pointer-events:none}
</style></head><body><section class="page">
<div class="band"></div>
${d.status === 'void' ? '<div class="void">VOID</div>' : ''}
<header class="head">
  <div>
    <div class="brandrow">${d.agency.logoUrl
      ? `<img class="logo" src="${esc(d.agency.logoUrl)}" alt="${esc(d.agency.name)}" onerror="this.style.display='none'">`
      : `<div class="mono">${esc(initials)}</div>`}<div class="name">${esc(d.agency.name)}</div></div>
    ${tax && d.legal?.name ? `<p class="addr"><b>${esc(d.legal.name)}</b></p>` : ''}
    <p class="addr">${[tax && d.legal?.address ? d.legal.address : d.agency.address, d.agency.phone, d.agency.email].filter(Boolean).map((x) => esc(x).replace(/\n/g, '<br>')).join('<br>')}</p>
  </div>
  <div class="doc">
    <h1>${esc(title)}</h1><div class="sub">${esc(sub)}</div>
    <dl class="meta">
      ${quote
        ? `<dt>Quote no.</dt><dd>${esc(d.number)}</dd><dt>Date</dt><dd>${esc(dateLabel(d.issuedOn))}</dd><dt>Valid until</dt><dd>${esc(dateLabel(d.validUntil))}</dd>`
        : `<dt>Invoice no.</dt><dd>${esc(d.number)}</dd><dt>Issued</dt><dd>${esc(dateLabel(d.issuedOn))}</dd><dt>Due</dt><dd>${esc(dateLabel(d.dueDate))}</dd>`}
      ${tax?.vatNumber ? `<dt>VAT no.</dt><dd>${esc(tax.vatNumber)}</dd>` : ''}
    </dl>
  </div>
</header>

<div class="parties">
  <div class="party"><div class="lbl">${quote ? 'Prepared for' : 'Billed to'}</div><p>${billedTo(d, where)}</p></div>
  <div class="party"><div class="lbl">Property</div><p>${d.where.propertyName ? `<b>${esc(d.where.propertyName)}</b><br>` : ''}${d.where.unitLabel ? `${esc(d.where.unitLabel)}<br>` : ''}${d.where.leaseStart ? `Lease ${esc(dateLabel(d.where.leaseStart))}${d.where.leaseEnd ? ` – ${esc(dateLabel(d.where.leaseEnd))}` : ''}` : ''}</p></div>
  ${quote
    ? `<div class="party"><div class="lbl">Valid until</div><p><b>${esc(dateLabel(d.validUntil))}</b></p></div>`
    : `<div class="party"><div class="lbl">${d.kind === 'monthly' ? 'Period' : 'Type'}</div><p><b>${d.kind === 'monthly' ? `Rent: ${esc(periodLabel(d.period))}` : 'Once-off charges'}</b></p></div>`}
</div>

${quote ? `<div class="due">
  <div><div class="lbl">Quote total</div><div class="big">${zar(d.total)}</div><span class="pill">Valid until ${esc(dateLabel(d.validUntil))}</span></div>
  <div><div class="lbl">Quote no.</div><span class="ref">${esc(d.number)}</span></div>
  <div><div class="lbl">To accept</div><div class="v">Reply to ${esc(d.agency.name)}</div></div>
</div>` : `<div class="due">
  <div><div class="lbl">Amount due</div><div class="big">${zar(d.outstanding)}</div><span class="pill">${esc(stamp)}</span></div>
  <div><div class="lbl">Payment reference</div><span class="ref">${esc(d.reference)}</span></div>
  <div><div class="lbl">Pay by</div><div class="v">EFT to ${bank ? esc(bank.accountHolder) : esc(d.agency.name)}</div></div>
</div>`}

<table><thead><tr><th>Item / Description</th><th class="r n">Qty</th><th class="r n">Rate</th>${showDisc ? '<th class="r n">Disc %</th>' : ''}<th class="r n">VAT</th><th class="r">${showIncl ? 'Excl. total' : 'Net amount'}</th>${showIncl ? '<th class="r">Incl. total</th>' : ''}</tr></thead><tbody>${lineRows}</tbody></table>
<div class="totals">
  <div><span>Subtotal</span><span>${zar(subtotal)}</span></div>
  <div><span>${tax ? esc(tax.description.replace(/\s*@\s*(.+)$/, ' ($1)')) : 'VAT'}</span><span>${zar(tax ? tax.amount : 0)}</span></div>
  <div class="grand"><span>Total</span><span>${zar(d.total)}</span></div>
</div>

${quote ? `<div class="lower">
  <div class="box"><h3>Notes</h3><p class="notes">${d.notes ? esc(d.notes) : 'No further notes.'}</p></div>
  <div class="box"><h3>Accepting this quote</h3>
    <p class="paynote">This is a quotation, not an invoice: nothing is owed until it is accepted and invoiced. Prices are valid until <b>${esc(dateLabel(d.validUntil))}</b>.</p>
    <p class="paynote">To accept, reply to ${esc(d.agency.name)}${contact ? ` (${contact})` : ''} quoting <b>${esc(d.number)}</b>.</p>
  </div>
</div>
` : `<div class="lower">
  <div class="box"><h3>Your account</h3>
    <div class="row"><span>This invoice</span><span>${zar(d.total)}</span></div>
    ${(d.credits ?? []).map((c) => `<div class="row"><span>Credit note ${esc(c.number)}</span><span>${zar(-Number(c.total))}</span></div>`).join('')}
    ${paidAmount > 0 ? `<div class="row"><span>Paid</span><span>${zar(-paidAmount)}</span></div>` : ''}
    <div class="row t"><span>Due on this invoice</span><span>${zar(d.outstanding)}</span></div>
    ${d.otherOwing > 0 ? `<div class="row"><span>Other unpaid invoices</span><span>${zar(d.otherOwing)}</span></div>
    <div class="row t"><span>Total owing</span><span>${zar(round2(d.outstanding + d.otherOwing))}</span></div>` : ''}
  </div>
  <div class="box"><h3>How to pay</h3>
    ${bank ? `<dl class="bank">
      <dt>Bank</dt><dd>${esc(bank.bank)}</dd>
      <dt>Account holder</dt><dd>${esc(bank.accountHolder)}</dd>
      ${bank.accountType ? `<dt>Account type</dt><dd>${esc(bank.accountType)}</dd>` : ''}
      <dt>Account no.</dt><dd>${esc(bank.accountNumber)}</dd>
      <dt>Branch code</dt><dd>${esc(bank.branchCode)}</dd>
      <dt>Reference</dt><dd>${esc(d.reference)}</dd>
    </dl>` : `<p class="paynote">Contact ${esc(d.agency.name)} for payment details${contact ? ` (${contact})` : ''}.</p>`}
    <p class="paynote">Quote <b>${esc(d.reference)}</b> exactly so your payment is matched to this invoice.</p>
  </div>
</div>
`}
<div class="spacer"></div>
<footer class="foot">
  <div><b>${esc(d.agency.name)}</b>${contact ? `<br>Questions about this ${quote ? 'quote' : 'invoice'}: ${contact}` : ''}</div>
  <div style="text-align:right">${esc(d.number)}<br>Powered by Locare</div>
</footer>
</section></body></html>`;
}

/** Load one quote for its document. RLS-scoped: null if not this agency's. */
export async function loadQuoteDocument(manager: EntityManager, quoteId: string): Promise<InvoiceDocument | null> {
  const [r] = await manager.query(
    `SELECT q.id, q.number, q.status, q.total::float8 AS total, q.line_items AS lines, q.notes,
            q.issue_date::text AS "issuedOn", q.valid_until::text AS "validUntil",
            l.start_date::text AS "leaseStart", l.end_date::text AS "leaseEnd",
            u.label AS "unitLabel", p.name AS "propertyName",
            tu.name AS "tenantName", tu.email AS "tenantEmail",
            v.name AS "agencyName", v.config->'branding' AS branding,
            v.config->'vat' AS vat, l.bill_to AS "billTo"
       FROM quotes q
       JOIN vendors v ON v.id = q.vendor_id
       LEFT JOIN leases l ON l.id = q.lease_id
       LEFT JOIN units u ON u.id = l.unit_id
       LEFT JOIN properties p ON p.id = u.property_id
       LEFT JOIN users tu ON tu.id = COALESCE(q.tenant_id, l.tenant_id)
      WHERE q.id = $1`,
    [quoteId],
  );
  if (!r) return null;
  const raw = typeof r.branding === 'string' ? JSON.parse(r.branding) : r.branding;
  const b = mergeBranding({ name: r.agencyName, ...(raw ?? {}) });
  const logo = b.logo?.imageUrl && /^(https?:|data:image\/)/i.test(b.logo.imageUrl) ? b.logo.imageUrl : undefined;
  return {
    id: r.id, number: r.number, kind: 'once_off', period: String(r.issuedOn).slice(0, 7),
    issuedOn: r.issuedOn, dueDate: r.validUntil, status: r.status, total: Number(r.total),
    lines: (typeof r.lines === 'string' ? JSON.parse(r.lines) : r.lines) ?? [],
    outstanding: Number(r.total), otherOwing: 0, reference: r.number,
    agency: {
      name: b.name, address: b.contact?.address, phone: b.contact?.phone, email: b.contact?.email,
      logoUrl: logo, brand: b.colors?.brand ?? '#0F6E56', accent: b.colors?.accent ?? '#C9A227',
    },
    tenant: { name: r.tenantName ?? undefined, email: r.tenantEmail ?? undefined },
    where: { propertyName: r.propertyName ?? undefined, unitLabel: r.unitLabel ?? undefined, leaseStart: r.leaseStart ?? undefined, leaseEnd: r.leaseEnd ?? undefined },
    banking: null,
    docType: 'quote',
    validUntil: r.validUntil,
    notes: r.notes,
    billTo: readBillTo(r.billTo),
    legal: readLegal(r.vat),
  };
}
