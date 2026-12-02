import { normaliseBillTo, readBillTo } from '../src/modules/billing/bill-to';

describe('normaliseBillTo', () => {
  it('tidies a company addressee', () => {
    expect(normaliseBillTo({ name: '  L323/Splendid  Commodities ', vatNumber: '4999 037 191', address: ' China Cash and Carry \r\n\r\n Crown Mines  \n JHB 2092 ' }))
      .toEqual({ name: 'L323/Splendid Commodities', vatNumber: '4999037191', address: 'China Cash and Carry\nCrown Mines\nJHB 2092' });
  });
  it('treats all-blank as "bill the tenant as is"', () => {
    expect(normaliseBillTo({ name: ' ', vatNumber: '', address: '\n' })).toBeNull();
    expect(normaliseBillTo(null)).toBeNull();
  });
  it('rejects a malformed VAT number', () => {
    expect(() => normaliseBillTo({ vatNumber: '123' })).toThrow('10 digits');
    expect(() => normaliseBillTo({ vatNumber: '5999037191' })).toThrow('10 digits');
  });
  it('keeps at most six address lines', () => {
    const r = normaliseBillTo({ address: 'a\nb\nc\nd\ne\nf\ng\nh' });
    expect(r?.address?.split('\n')).toHaveLength(6);
  });
});

describe('readBillTo', () => {
  it('reads jsonb as object or string, and ignores junk', () => {
    expect(readBillTo('{"name":"X","vatNumber":"4999037191"}')).toEqual({ name: 'X', vatNumber: '4999037191' });
    expect(readBillTo({ name: 5 })).toBeNull();
    expect(readBillTo('not json')).toBeNull();
    expect(readBillTo(null)).toBeNull();
  });
});
