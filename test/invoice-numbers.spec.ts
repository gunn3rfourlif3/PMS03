import { defaultInvoicePrefix, formatInvoiceNumber, saYear } from '../src/modules/billing/invoice-number';
import { buildOnceOffInvoice, checkOnceOffLines } from '../src/modules/billing/invoice-calc';
import { checkBanking, normaliseBanking } from '../src/modules/billing/vat-settings.service';
import { invoicePalette, renderInvoiceHtml, InvoiceDocument } from '../src/modules/billing/invoice-document';
import { matchStatement } from '../src/providers/payment/statement-import';
import { areaForPath } from '../src/modules/staff/permissions';
import { ZaVatTaxProfile } from '../src/providers/policy/za/za-vat.tax';

describe('invoice numbers', () => {
  it('derives a prefix from the agency name', () => {
    expect(defaultInvoicePrefix('Midnight Masquerade')).toBe('MM');
    expect(defaultInvoicePrefix('Cape Coast Property Group')).toBe('CCP');
    expect(defaultInvoicePrefix('Locare')).toBe('LOC');
    expect(defaultInvoicePrefix('')).toBe('INV');
    expect(defaultInvoicePrefix('午夜')).toBe('INV');
  });

  it('pads the sequence to six digits', () => {
    expect(formatInvoiceNumber('MM', 2026, 412)).toBe('MM-2026-000412');
    expect(formatInvoiceNumber('MM', 2027, 1)).toBe('MM-2027-000001');
  });

  it('turns the year over at midnight in South Africa, not UTC', () => {
    expect(saYear(new Date('2026-12-31T21:59:00Z'))).toBe(2026);
    expect(saYear(new Date('2026-12-31T22:00:00Z'))).toBe(2027);
  });
});

describe('once-off invoice and quote lines', () => {
  const tax = new ZaVatTaxProfile();

  it('refuses empty, unnamed, zero, negative and fractional-cent lines', () => {
    expect(checkOnceOffLines([])).toEqual({ error: 'Add at least one line.' });
    expect(checkOnceOffLines([{ description: ' ', quantity: 1, rate: 10 }])).toEqual({ error: 'Line 1 needs a description.' });
    expect(checkOnceOffLines([{ description: 'Key', quantity: 1, rate: 0 }])).toEqual({ error: 'Line 1 needs a rate above zero.' });
    expect(checkOnceOffLines([{ description: 'Key', quantity: 0, rate: 5 }])).toEqual({ error: 'Line 1 needs a quantity above zero.' });
    expect(checkOnceOffLines([{ description: 'Key', quantity: 1, rate: 10.00005 }])).toEqual({ error: 'Line 1: the rate has too many decimals (four at most).' });
    expect('error' in checkOnceOffLines(Array.from({ length: 31 }, () => ({ description: 'x', quantity: 1, rate: 1 })))).toBe(true);
  });

  it('cleans what it accepts; an unknown VAT type is no VAT', () => {
    const r = checkOnceOffLines([{ description: '  Replacement   key ', quantity: '2', rate: '350.5', vatType: 'lots' }]);
    expect(r).toEqual({ lines: [{ description: 'Replacement key', quantity: 2, rate: 350.5, vatType: 'none' }] });
  });

  it('prices quantity × rate and charges VAT on standard lines only', () => {
    const { lineItems, total, subtotal, taxTotal } = buildOnceOffInvoice(
      [
        { description: 'Damage to door', quantity: 1, rate: 1200, vatType: 'exempt' },
        { itemCode: 'CLEAN', description: 'Deep clean', quantity: 2, rate: 150, vatType: 'standard' },
      ],
      tax, { vatNumber: '4123456789' },
    );
    expect(subtotal).toBe(1500);
    expect(taxTotal).toBe(45);
    expect(total).toBe(1545);
    const clean = lineItems.find((l) => l.itemCode === 'CLEAN')!;
    expect(clean).toMatchObject({ amount: 300, quantity: 2, rate: 150, vatType: 'standard', vatable: true });
    expect(lineItems.find((l) => l.kind === 'tax')!.vatNumber).toBe('4123456789');
  });

  it('accepts a tariff to four decimals and carries a meter reading through', () => {
    const r = checkOnceOffLines([{ description: 'Electricity', quantity: 420, rate: '3.9512', vatType: 'none',
      reading: { meterId: '11111111-1111-4111-8111-111111111111', readingDate: '2026-11-30', reading: '12765', tariffRate: '3.9512' } }]);
    expect('lines' in r && r.lines[0]).toMatchObject({ rate: 3.9512, reading: { reading: 12765, tariffRate: 3.9512, cost: null, estimated: false } });
    const { lineItems } = buildOnceOffInvoice((r as any).lines, null);
    expect(lineItems[0]).toMatchObject({ amount: 1659.5, reading: { meterId: '11111111-1111-4111-8111-111111111111' } });
  });

  it('takes an opening reading for a meter with none on record, dated before the current one', () => {
    const base = { meterId: '11111111-1111-4111-8111-111111111111', readingDate: '2026-11-30', reading: 500, tariffRate: 3 };
    const ok = checkOnceOffLines([{ description: 'Water', quantity: 1, rate: 3, reading: { ...base, previous: { readingDate: '2026-10-31', reading: '480' } } }]);
    expect('lines' in ok && ok.lines[0].reading!.previous).toEqual({ readingDate: '2026-10-31', reading: 480 });
    expect(checkOnceOffLines([{ description: 'Water', quantity: 1, rate: 3, reading: { ...base, previous: { readingDate: '2026-12-01', reading: 480 } } }]))
      .toEqual({ error: 'Line 1: the previous reading must be dated before this one.' });
  });

  it('refuses an incomplete meter reading', () => {
    expect(checkOnceOffLines([{ description: 'Water', quantity: 1, rate: 5, reading: { meterId: 'x', readingDate: '2026-11-30' } }]))
      .toEqual({ error: 'Line 1: the meter reading is incomplete.' });
  });

  it('drops a standard line to no VAT without a tax profile', () => {
    const { lineItems, total } = buildOnceOffInvoice([{ description: 'Cleaning', quantity: 1, rate: 800, vatType: 'standard' }], null);
    expect(lineItems.some((l) => l.kind === 'tax')).toBe(false);
    expect(lineItems[0].vatType).toBe('none');
    expect(total).toBe(800);
  });
});

describe('banking settings', () => {
  it('accepts a complete account and strips spaces', () => {
    expect(checkBanking({ bank: 'FNB / RMB', accountHolder: 'Locare (Pty) Ltd', accountNumber: '6322 7011 177', branchCode: '250 655' }))
      .toEqual({ value: { bank: 'FNB / RMB', accountHolder: 'Locare (Pty) Ltd', accountNumber: '63227011177', branchCode: '250655' } });
  });
  it('clears when everything is empty', () => {
    expect(checkBanking({})).toEqual({ value: null });
  });
  it('refuses a bad account number or branch code', () => {
    expect(checkBanking({ bank: 'FNB', accountHolder: 'X Ltd', accountNumber: '12ab', branchCode: '250655' })).toEqual({ error: 'An account number is 6 to 16 digits.' });
    expect(checkBanking({ bank: 'FNB', accountHolder: 'X Ltd', accountNumber: '63227011177', branchCode: '2506' })).toEqual({ error: 'A branch code is 6 digits.' });
  });
  it('treats a partial stored block as not set', () => {
    expect(normaliseBanking({ bank: 'FNB' })).toBeNull();
  });
});

describe('invoice document', () => {
  const doc: InvoiceDocument = {
    id: '3f9a2c71-0000-4000-8000-000000000000', number: 'MM-2026-000412', kind: 'once_off', period: '2026-11',
    issuedOn: '2026-11-30', dueDate: '2026-12-07', status: 'issued', total: 1545,
    lines: [
      { kind: 'charge', description: 'Damage <door>', amount: 1200, quantity: 1, rate: 1200, vatType: 'exempt' },
      { kind: 'charge', description: 'Admin fee', amount: 300, quantity: 2, rate: 150, vatType: 'standard', vatable: true, itemCode: 'ADMIN' },
      { kind: 'tax', description: 'VAT @ 15%', amount: 45, vatNumber: '4123456789' },
    ],
    outstanding: 1545, otherOwing: 0, reference: 'RENT3F9A2C71',
    agency: { name: 'Midnight Masquerade', brand: '#2FD08A', accent: '#FFB357', email: 'admin@mm.demo' },
    tenant: { name: 'Sipho Dlamini' }, where: { propertyName: 'Masquerade Heights', unitLabel: 'Masquerade Heights 304' },
    banking: { bank: 'FNB', accountHolder: 'MM Trust', accountNumber: '63227011177', branchCode: '250655' },
  };

  it('is a tax invoice when VAT was charged, with number, VAT no. and reference', () => {
    const html = renderInvoiceHtml(doc);
    expect(html).toContain('Tax invoice');
    expect(html).toContain('MM-2026-000412');
    expect(html).toContain('4123456789');
    expect(html).toContain('RENT3F9A2C71');
    expect(html).toContain('VAT (15%)');
    expect(html).toContain('63227011177');
  });

  it('has Qty, Rate, VAT and Net amount columns, and renders a quote without payment details', () => {
    const html = renderInvoiceHtml(doc);
    expect(html).toContain('Net amount');
    expect(html).toContain('Exempt');
    expect(html).toContain('ADMIN');
    const q = renderInvoiceHtml({ ...doc, docType: 'quote', validUntil: '2026-12-31', notes: 'Includes materials' });
    expect(q).toContain('Quotation');
    expect(q).toContain('31 December 2026');
    expect(q).toContain('Includes materials');
    expect(q).not.toContain('How to pay');
  });

  it('escapes what staff typed', () => {
    const html = renderInvoiceHtml(doc);
    expect(html).toContain('Damage &lt;door&gt;');
    expect(html).not.toContain('Damage <door>');
  });

  it('tells the tenant to ask when no bank account is set', () => {
    expect(renderInvoiceHtml({ ...doc, banking: null })).toContain('Contact Midnight Masquerade for payment details');
  });

  it('keeps brand-coloured text readable on white', () => {
    const c = invoicePalette('#2FD08A', '#FFB357');
    const lum = (h: string) => {
      const n = parseInt(h.slice(1), 16);
      const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
    };
    expect(1.05 / (lum(c.text) + 0.05)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('statement matching by invoice number', () => {
  it('matches a payment that quotes the printed number', () => {
    const r = matchStatement(
      [{ id: 'l1', date: '2026-12-03', amount: 1545, reference: 'MM-2026-000412 Sipho', description: '' } as any],
      [{ id: '3f9a2c71-0000-4000-8000-000000000000', outstanding: 1545, dueDate: '2026-12-07', number: 'MM-2026-000412' }],
    );
    expect(r.matched).toHaveLength(1);
  });
});

describe('staff area', () => {
  it('puts invoices under Billing and banking under Settings', () => {
    expect(areaForPath('/api/invoices')).toBe('billing');
    expect(areaForPath('/api/invoices/abc/pdf')).toBe('billing');
    expect(areaForPath('/api/settings/banking')).toBe('settings');
  });
});
