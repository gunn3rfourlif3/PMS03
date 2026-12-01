import { checkManualReceipt, paymentReference } from '../src/modules/billing/receipts.service';
import { renderReceiptHtml, ReceiptDocument } from '../src/modules/billing/receipt-document';

const TODAY = '2026-12-01';

describe('checkManualReceipt', () => {
  it('accepts a plain cash receipt and defaults the date to today', () => {
    const v = checkManualReceipt({ receivedFrom: ' Sipho ', amount: '1500.5', method: 'cash' }, TODAY);
    expect(v).toEqual({ receivedFrom: 'Sipho', amount: 1500.5, method: 'cash', receivedOn: TODAY, reference: null, description: null });
  });
  it('rejects zero, negative and non-numeric amounts', () => {
    for (const amount of [0, -5, 'abc', '']) expect(() => checkManualReceipt({ amount }, TODAY)).toThrow('above zero');
  });
  it('rejects more than two decimals', () => {
    expect(() => checkManualReceipt({ amount: 10.005 }, TODAY)).toThrow('2 decimals');
  });
  it('rejects a future or malformed date', () => {
    expect(() => checkManualReceipt({ amount: 10, receivedOn: '2026-12-02' }, TODAY)).toThrow('future');
    expect(() => checkManualReceipt({ amount: 10, receivedOn: '01/12/2026' }, TODAY)).toThrow('not a date');
  });
  it('falls back to cash for an unknown method', () => {
    expect(checkManualReceipt({ amount: 10, method: 'bitcoin' }, TODAY).method).toBe('cash');
  });
});

describe('paymentReference', () => {
  it('keeps what staff typed and drops the random id stored when they typed nothing', () => {
    expect(paymentReference('manual:FNB 12345')).toBe('FNB 12345');
    expect(paymentReference('manual:3f2a1b4c-1d2e-4f5a-9b8c-7d6e5f4a3b2c')).toBeNull();
    expect(paymentReference(null)).toBeNull();
  });
});

describe('renderReceiptHtml', () => {
  const doc: ReceiptDocument = {
    id: 'x', number: 'MM-R-2026-000001', receivedOn: '2026-11-30', issuedOn: '2026-12-01',
    receivedFrom: 'Sipho <Dlamini>', amount: 15600, method: 'eft', reference: 'RENT1234', description: null,
    manual: false, invoices: ['MM-2026-000412'],
    agency: { name: 'Midnight Masquerade', brand: '#2FD08A', accent: '#FFB357' }, where: { unitLabel: 'Masquerade Heights 304' },
  };
  it('shows the number, payer (escaped), invoice and method', () => {
    const html = renderReceiptHtml(doc);
    expect(html).toContain('MM-R-2026-000001');
    expect(html).toContain('Sipho &lt;Dlamini&gt;');
    expect(html).toContain('MM-2026-000412');
    expect(html).toContain('EFT / bank transfer');
  });
});
