import { InvoiceLineItem } from './invoice.entity';
import { TaxProfile } from '@providers/policy/policy.interfaces';

/**
 * Pure invoice math (no DB/framework) so pricing + tax is unit-testable.
 *
 * Convention: rent and other charges are treated as tax-EXCLUSIVE; the tax
 * profile computes the tax line. Swap to inclusive per market later if needed.
 */

export interface RentInvoiceParts {
  lineItems: InvoiceLineItem[];
  total: number;
}

export interface ChargeInput {
  kind: 'rent' | 'utility' | 'levy' | 'late_fee';
  description: string;
  amount: number; // tax-exclusive, major units
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

export interface Proration {
  amount: number;       // pro-rated rent for the first month
  days: number;         // days charged (start day .. month end, inclusive)
  daysInMonth: number;
  prorated: boolean;    // false when the lease starts on the 1st (full month)
}

/**
 * Pro-rata a first month's rent when a lease starts mid-month: charge for the
 * days from the start date to month-end (inclusive). A start on the 1st bills a
 * full month.
 */
export function prorateFirstMonth(rentAmount: number, startDate: string): Proration {
  const d = new Date(`${startDate}T00:00:00Z`);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const day = d.getUTCDate();
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  if (!Number.isFinite(day) || day <= 1) {
    return { amount: round2(rentAmount), days: daysInMonth, daysInMonth, prorated: false };
  }
  const days = daysInMonth - day + 1;
  return { amount: round2((rentAmount * days) / daysInMonth), days, daysInMonth, prorated: true };
}

/**
 * Whether VAT is charged on a lease's rent.
 *
 * Both must hold: the agency is VAT-registered, and the property is let
 * commercially. Renting out a dwelling is an exempt supply in South Africa
 * (VAT Act s12(c)), so residential rent carries no VAT whatever the agency's
 * registration — the registration governs VAT on the agency's own fees. Before
 * this, every invoice for every agency carried 15%, residential or not.
 *
 * Strict `=== true` on both: a missing setting, a string "true" from a form, or
 * anything else unexpected must fall to "no VAT", never to charging it.
 */
export function vatApplies(
  vat: { registered?: unknown } | null | undefined,
  propertyAttributes: Record<string, unknown> | null | undefined,
  unitAttributes?: Record<string, unknown> | null,
): boolean {
  // A unit can override its building: shops downstairs, flats upstairs. A unit
  // that says nothing follows the building.
  const unit = unitAttributes?.commercial;
  const commercial = unit === true || unit === false ? unit : propertyAttributes?.commercial === true;
  return vat?.registered === true && commercial === true;
}

/**
 * `tax` is null when VAT does not apply (see vatApplies): the invoice is then
 * the charges alone, and the ledger posting has no VAT Output line.
 */
export function buildRentInvoice(
  charges: ChargeInput[],
  tax: TaxProfile | null,
  opts: { vatNumber?: string } = {},
): RentInvoiceParts {
  const lineItems: InvoiceLineItem[] = charges.map((c) => ({
    kind: c.kind,
    description: c.description,
    amount: round2(c.amount),
  }));

  if (tax) {
    const taxable = charges.reduce((s, c) => s + c.amount, 0);
    const taxAmount = round2(tax.computeTax(taxable));
    if (taxAmount > 0) {
      lineItems.push({
        kind: 'tax',
        description: `VAT @ ${tax.ratePct}%`,
        amount: taxAmount,
        ...(opts.vatNumber ? { vatNumber: opts.vatNumber } : {}),
      });
    }
  }

  const total = round2(lineItems.reduce((s, li) => s + li.amount, 0));
  return { lineItems, total };
}

/**
 * How a line is taxed. 'standard' is VAT at the profile's rate (15%) and needs
 * a VAT-registered agency; 'zero' (zero-rated) and 'exempt' (e.g. residential
 * rent, s12(c)) carry no VAT but are named on a tax invoice; 'none' is an
 * agency that is not registered at all.
 */
export type VatType = 'standard' | 'zero' | 'exempt' | 'none';
export const VAT_TYPES: readonly VatType[] = ['standard', 'zero', 'exempt', 'none'];

/**
 * A meter reading captured on the document itself. The server prices it —
 * quantity is the consumption since the previous reading, rate the tariff —
 * and an invoice captures it (linked, so the monthly run never bills it again).
 */
export interface LineReading {
  meterId: string;
  readingDate: string;          // YYYY-MM-DD
  reading?: number | null;      // the dial, for a metered point
  tariffRate?: number | null;   // rand per unit
  cost?: number | null;         // the period's cost, for an unmetered service
  estimated?: boolean;
  /**
   * The opening reading, for a meter that has none on record yet: captured
   * first, so this document can bill the usage since then. Ignored when the
   * meter already has an earlier reading — the record wins.
   */
  previous?: { readingDate: string; reading: number } | null;
}

/** One line of a once-off invoice or a quote: quantity × rate, its own VAT treatment. */
export interface ChargeLineInput {
  itemCode?: string;
  description: string;
  quantity: number;
  rate: number;       // tax-exclusive, per unit, major units
  vatType: VatType;
  /** Percentage off quantity × rate, 0–<100, two decimals. */
  discountPct?: number;
  reading?: LineReading;
}
/** @deprecated name kept for callers; same shape. */
export type OnceOffLineInput = ChargeLineInput;

export const ONCE_OFF_MAX_LINES = 30;
export const ONCE_OFF_MAX_AMOUNT = 10_000_000;

const decimals = (n: number, d: number) => Math.abs(Math.round(n * 10 ** d) - n * 10 ** d) < 1e-6;

/**
 * Check and normalise invoice / quote lines. Returns the reason it is refused,
 * in words staff can act on, or the cleaned lines. Pure, so the rules are
 * tested without a database.
 */
export function checkOnceOffLines(raw: unknown): { error: string } | { lines: ChargeLineInput[] } {
  if (!Array.isArray(raw) || raw.length === 0) return { error: 'Add at least one line.' };
  if (raw.length > ONCE_OFF_MAX_LINES) return { error: `A document can have at most ${ONCE_OFF_MAX_LINES} lines.` };
  const lines: ChargeLineInput[] = [];
  for (const [i, r] of raw.entries()) {
    const n = i + 1;
    const description = String((r as any)?.description ?? '').trim().replace(/\s+/g, ' ');
    const itemCode = String((r as any)?.itemCode ?? '').trim().slice(0, 40);
    const quantity = Number((r as any)?.quantity ?? 1);
    const rate = Number((r as any)?.rate ?? (r as any)?.amount);
    const vt = (r as any)?.vatType;
    const vatType: VatType = (VAT_TYPES as readonly string[]).includes(vt) ? vt : (r as any)?.vat === true ? 'standard' : 'none';
    if (!description) return { error: `Line ${n} needs a description.` };
    if (description.length > 200) return { error: `Line ${n}: keep the description under 200 characters.` };
    if (!Number.isFinite(quantity) || quantity <= 0) return { error: `Line ${n} needs a quantity above zero.` };
    if (quantity > 1_000_000 || !decimals(quantity, 3)) return { error: `Line ${n}: check the quantity (up to three decimals).` };
    if (!Number.isFinite(rate) || rate <= 0) return { error: `Line ${n} needs a rate above zero.` };
    // Four decimals: utility tariffs are quoted to the hundredth of a cent.
    if (!decimals(rate, 4)) return { error: `Line ${n}: the rate has too many decimals (four at most).` };
    if (round2(quantity * rate) > ONCE_OFF_MAX_AMOUNT) return { error: `Line ${n}: that amount is too large for one line.` };
    const rawDisc = (r as any)?.discountPct;
    const discountPct = rawDisc === undefined || rawDisc === null || rawDisc === '' ? 0 : Number(rawDisc);
    if (!Number.isFinite(discountPct) || discountPct < 0 || discountPct >= 100 || !decimals(discountPct, 2)) {
      return { error: `Line ${n}: a discount is 0 to 99.99%.` };
    }
    const rd = (r as any)?.reading;
    let reading: LineReading | undefined;
    if (rd && typeof rd === 'object') {
      const opt = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
      reading = {
        meterId: String(rd.meterId ?? ''), readingDate: String(rd.readingDate ?? ''),
        reading: opt(rd.reading), tariffRate: opt(rd.tariffRate), cost: opt(rd.cost), estimated: rd.estimated === true,
      };
      if (!/^[0-9a-f-]{36}$/i.test(reading.meterId) || !/^\d{4}-\d{2}-\d{2}$/.test(reading.readingDate)) {
        return { error: `Line ${n}: the meter reading is incomplete.` };
      }
      const pv = rd.previous;
      if (pv && typeof pv === 'object') {
        const pr = Number(pv.reading);
        const pd = String(pv.readingDate ?? '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(pd) || !Number.isFinite(pr) || pr < 0) return { error: `Line ${n}: check the previous reading and its date.` };
        if (pd >= reading.readingDate) return { error: `Line ${n}: the previous reading must be dated before this one.` };
        reading.previous = { readingDate: pd, reading: pr };
      }
      for (const k of ['reading', 'tariffRate', 'cost'] as const) {
        const v = reading[k];
        if (v !== null && v !== undefined && (!Number.isFinite(v) || v < 0)) return { error: `Line ${n}: check the meter reading figures.` };
      }
    }
    lines.push({ ...(itemCode ? { itemCode } : {}), description, quantity, rate: Math.round(rate * 10000) / 10000, vatType, ...(discountPct > 0 ? { discountPct } : {}), ...(reading ? { reading } : {}) });
  }
  return { lines };
}

/** quantity × rate less the discount, to the cent. */
export function lineNet(quantity: number, rate: number, discountPct = 0): number {
  return round2(quantity * rate * (1 - (discountPct || 0) / 100));
}

/**
 * The invoice (or quote) a set of lines adds up to. Each line is a 'charge'
 * of quantity × rate, rounded to the cent; VAT, when `tax` is given, on the
 * 'standard' lines only — a damage recovery and an agency fee can sit on one
 * invoice with different treatment. Without a tax profile (an agency not
 * registered) no line is charged VAT, whatever it asked for.
 */
export function buildOnceOffInvoice(
  lines: ChargeLineInput[],
  tax: TaxProfile | null,
  opts: { vatNumber?: string } = {},
): RentInvoiceParts & { subtotal: number; taxTotal: number } {
  const lineItems: InvoiceLineItem[] = lines.map((l) => {
    const vatType: VatType = !tax && l.vatType === 'standard' ? 'none' : l.vatType;
    return {
      kind: 'charge',
      description: l.description,
      amount: lineNet(l.quantity, l.rate, l.discountPct),
      quantity: l.quantity,
      rate: Math.round(l.rate * 10000) / 10000,
      vatType,
      ...(l.discountPct ? { discountPct: l.discountPct } : {}),
      ...(l.itemCode ? { itemCode: l.itemCode } : {}),
      ...(l.reading ? { reading: l.reading } : {}),
      ...(tax && vatType === 'standard' ? { vatable: true } : {}),
    };
  });
  const subtotal = round2(lineItems.reduce((s, li) => s + li.amount, 0));
  const taxable = lineItems.filter((li) => li.vatable).reduce((s, li) => s + li.amount, 0);
  let taxTotal = 0;
  if (tax && taxable > 0) {
    taxTotal = round2(tax.computeTax(taxable));
    if (taxTotal > 0) {
      lineItems.push({
        kind: 'tax',
        description: `VAT @ ${tax.ratePct}%`,
        amount: taxTotal,
        ...(opts.vatNumber ? { vatNumber: opts.vatNumber } : {}),
      });
    }
  }
  return { lineItems, total: round2(subtotal + taxTotal), subtotal, taxTotal };
}
