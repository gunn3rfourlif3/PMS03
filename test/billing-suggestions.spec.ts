import { checkCredit, splitCredit } from '../src/modules/billing/credit-note-calc';
import { buildStatement } from '../src/modules/billing/lease-statement';
import { checkInvoicing, dueDateFor, normaliseInvoicing } from '../src/modules/billing/vat-settings.service';
import { buildOnceOffInvoice, checkOnceOffLines, lineNet, vatApplies } from '../src/modules/billing/invoice-calc';
import { formatContinuousNumber } from '../src/modules/billing/invoice-number';
import { applyPayment } from '../src/modules/billing/payment-alloc';

describe('credit notes', () => {
  const lines: any[] = [
    { kind: 'rent', description: 'Rent', amount: 5156.46 },
    { kind: 'tax', description: 'VAT @ 15%', amount: 773.47 },
  ];
  it('splits a full credit back into the VAT and income the invoice posted', () => {
    expect(splitCredit(lines, 5929.93, 5929.93)).toEqual({ tax: 773.47, net: 5156.46, income: 5156.46, recovery: 0 });
  });
  it('splits a part credit in the same proportion', () => {
    const s = splitCredit(lines, 5929.93, 1150);
    expect(s.tax).toBe(150);
    expect(s.net).toBe(1000);
  });
  it('sends the utility share back to recovery', () => {
    const s = splitCredit([{ kind: 'rent', amount: 800 }, { kind: 'utility', amount: 200 }] as any, 1000, 500);
    expect(s).toEqual({ tax: 0, net: 500, income: 400, recovery: 100 });
  });
  it('refuses more than is left to credit, no reason, or a void invoice', () => {
    expect(checkCredit({ amount: 100, reason: 'Overcharged', invoiceTotal: 1000, alreadyCredited: 950, status: 'issued' })).toEqual({ error: 'At most R 50.00 of this invoice can still be credited.' });
    expect('error' in checkCredit({ amount: 10, reason: '', invoiceTotal: 1000, alreadyCredited: 0, status: 'issued' })).toBe(true);
    expect('error' in checkCredit({ amount: 10, reason: 'x y z', invoiceTotal: 1000, alreadyCredited: 0, status: 'void' })).toBe(true);
    expect(checkCredit({ amount: '50', reason: ' Wrong  meter ', invoiceTotal: 1000, alreadyCredited: 0, status: 'paid' })).toEqual({ amount: 50, reason: 'Wrong meter' });
  });
});

describe('part payments', () => {
  it('a second part-payment that clears the balance marks the invoice paid', () => {
    expect(applyPayment(1000, 600, 400).status).toBe('paid');
    expect(applyPayment(1000, 600, 100).status).toBe('partly_paid');
  });
});

describe('statement', () => {
  it('runs the balance from the brought-forward figure', () => {
    const s = buildStatement(500, [
      { date: '2026-11-05', kind: 'payment', ref: 'INV1', description: 'Payment', amount: -500 },
      { date: '2026-11-01', kind: 'invoice', ref: 'INV2', description: 'Rent', amount: 5929.93 },
      { date: '2026-11-20', kind: 'credit', ref: 'CN1', description: 'Credit', amount: -100 },
    ]);
    expect(s.lines.map((l) => l.ref)).toEqual(['INV2', 'INV1', 'CN1']);
    expect(s.closing).toBe(5829.93);
    expect([s.invoiced, s.received, s.credited]).toEqual([5929.93, 500, 100]);
  });
});

describe('invoicing settings', () => {
  it('defaults to yearly numbering and the 7th', () => {
    expect(normaliseInvoicing(null)).toEqual({ billUtilities: false, numberFormat: 'yearly', dueDay: 7 });
  });
  it('validates prefix, format and due day', () => {
    expect(checkInvoicing({ numberPrefix: 'inv', numberFormat: 'continuous', dueDay: 0 }, normaliseInvoicing(null)))
      .toEqual({ value: { numberPrefix: 'INV', numberFormat: 'continuous', dueDay: 0 } });
    expect('error' in checkInvoicing({ numberPrefix: '1X' }, normaliseInvoicing(null))).toBe(true);
    expect('error' in checkInvoicing({ dueDay: 31 }, normaliseInvoicing(null))).toBe(true);
  });
  it('works out month-end and fixed due dates', () => {
    expect(dueDateFor('2026-10', 0)).toBe('2026-10-31');
    expect(dueDateFor('2027-02', 0)).toBe('2027-02-28');
    expect(dueDateFor('2026-12', 7)).toBe('2026-12-07');
  });
  it('formats continuous numbers like their current system', () => {
    expect(formatContinuousNumber('INV', 213)).toBe('INV0000213');
  });
});

describe('discounts', () => {
  it('takes the discount off the line before VAT', () => {
    expect(lineNet(2, 100, 10)).toBe(180);
    const checked = checkOnceOffLines([{ description: 'Rental', quantity: 1, rate: 1000, vatType: 'standard', discountPct: 5 }]);
    expect('lines' in checked && checked.lines[0].discountPct).toBe(5);
    const inv = buildOnceOffInvoice((checked as any).lines, { ratePct: 15, computeTax: (n: number) => n * 0.15 } as any);
    expect(inv.subtotal).toBe(950);
    expect(inv.taxTotal).toBe(142.5);
  });
  it('refuses a 100% or negative discount', () => {
    expect('error' in checkOnceOffLines([{ description: 'X', quantity: 1, rate: 10, vatType: 'none', discountPct: 100 }])).toBe(true);
    expect('error' in checkOnceOffLines([{ description: 'X', quantity: 1, rate: 10, vatType: 'none', discountPct: -1 }])).toBe(true);
  });
});

describe('VAT per unit', () => {
  const vat = { registered: true };
  it('follows the building unless the unit says otherwise', () => {
    expect(vatApplies(vat, { commercial: true }, {})).toBe(true);
    expect(vatApplies(vat, { commercial: true }, { commercial: false })).toBe(false);
    expect(vatApplies(vat, {}, { commercial: true })).toBe(true);
    expect(vatApplies({ registered: false }, {}, { commercial: true })).toBe(false);
  });
});
