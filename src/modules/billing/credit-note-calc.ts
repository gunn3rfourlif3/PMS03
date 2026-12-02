import { InvoiceLineItem } from './invoice.entity';

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * How a credit of `amount` (VAT inclusive) against an invoice splits: VAT in
 * the invoice's own proportion, and the rest between income and utility
 * recovery in theirs, so the ledger reverses what the invoice posted. Pure.
 */
export function splitCredit(lines: InvoiceLineItem[], invoiceTotal: number, amount: number): {
  tax: number; net: number; income: number; recovery: number;
} {
  const total = Number(invoiceTotal);
  const taxOnInvoice = lines.filter((l) => l.kind === 'tax').reduce((s, l) => s + Number(l.amount), 0);
  const recoveryOnInvoice = lines.filter((l) => l.kind === 'utility').reduce((s, l) => s + Number(l.amount), 0);
  const tax = total > 0 ? round2(amount * (taxOnInvoice / total)) : 0;
  const net = round2(amount - tax);
  const netOnInvoice = total - taxOnInvoice;
  const recovery = netOnInvoice > 0 ? round2(net * (recoveryOnInvoice / netOnInvoice)) : 0;
  return { tax, net, income: round2(net - recovery), recovery };
}

/** Validate a credit request against what can still be credited. */
export function checkCredit(o: { amount: unknown; reason: unknown; invoiceTotal: number; alreadyCredited: number; status: string }):
  { error: string } | { amount: number; reason: string } {
  if (o.status === 'void' || o.status === 'draft') return { error: 'This invoice cannot be credited.' };
  const amount = Number(o.amount);
  if (!Number.isFinite(amount) || amount <= 0) return { error: 'Enter an amount above zero.' };
  if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) return { error: 'The amount can have at most 2 decimals.' };
  const left = round2(Number(o.invoiceTotal) - Number(o.alreadyCredited));
  if (amount > left + 0.004) return { error: `At most R ${left.toFixed(2)} of this invoice can still be credited.` };
  const reason = String(o.reason ?? '').trim().replace(/\s+/g, ' ').slice(0, 300);
  if (reason.length < 3) return { error: 'Give the reason for the credit; it prints on the credit note.' };
  return { amount: round2(amount), reason };
}
