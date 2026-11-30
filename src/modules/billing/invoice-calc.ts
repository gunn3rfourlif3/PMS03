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
): boolean {
  return vat?.registered === true && propertyAttributes?.commercial === true;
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

export interface OnceOffLineInput {
  description: string;
  amount: number; // tax-exclusive, major units
  vat?: boolean;
}

export const ONCE_OFF_MAX_LINES = 20;
export const ONCE_OFF_MAX_AMOUNT = 10_000_000;

/**
 * Check and normalise a once-off invoice's lines. Returns the reason it is
 * refused, in words staff can act on, or the cleaned lines. Pure, so the rules
 * are tested without a database.
 */
export function checkOnceOffLines(raw: unknown): { error: string } | { lines: OnceOffLineInput[] } {
  if (!Array.isArray(raw) || raw.length === 0) return { error: 'Add at least one line.' };
  if (raw.length > ONCE_OFF_MAX_LINES) return { error: `An invoice can have at most ${ONCE_OFF_MAX_LINES} lines.` };
  const lines: OnceOffLineInput[] = [];
  for (const [i, r] of raw.entries()) {
    const description = String((r as any)?.description ?? '').trim().replace(/\s+/g, ' ');
    const amount = Number((r as any)?.amount);
    if (!description) return { error: `Line ${i + 1} needs a description.` };
    if (description.length > 200) return { error: `Line ${i + 1}: keep the description under 200 characters.` };
    if (!Number.isFinite(amount) || amount <= 0) return { error: `Line ${i + 1} needs an amount above zero.` };
    if (amount > ONCE_OFF_MAX_AMOUNT) return { error: `Line ${i + 1}: that amount is too large for one line.` };
    if (Math.abs(Math.round(amount * 100) - amount * 100) > 1e-6) return { error: `Line ${i + 1}: use rands and cents (two decimals at most).` };
    lines.push({ description, amount: round2(amount), vat: (r as any)?.vat === true });
  }
  return { lines };
}

/**
 * A once-off invoice: each line is a 'charge'; VAT, when `tax` is given, on the
 * lines marked `vat` only — a damage recovery and an agency fee can sit on one
 * invoice with different VAT treatment.
 */
export function buildOnceOffInvoice(
  lines: OnceOffLineInput[],
  tax: TaxProfile | null,
  opts: { vatNumber?: string } = {},
): RentInvoiceParts {
  const lineItems: InvoiceLineItem[] = lines.map((l) => ({
    kind: 'charge', description: l.description, amount: round2(l.amount), ...(tax && l.vat ? { vatable: true } : {}),
  }));
  const taxable = lines.filter((l) => l.vat).reduce((s, l) => s + l.amount, 0);
  if (tax && taxable > 0) {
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
  return { lineItems, total: round2(lineItems.reduce((s, li) => s + li.amount, 0)) };
}
