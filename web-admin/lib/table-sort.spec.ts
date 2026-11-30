import { compareValues, parseCell } from './table-sort';

const kind = (s: string) => parseCell(s).kind;
const sorted = (xs: string[]) => [...xs].sort((a, b) => compareValues(parseCell(a), parseCell(b)));

describe('table sort', () => {
  it('reads money in every format the app prints', () => {
    expect(parseCell('R 1 200.00')).toEqual({ kind: 'number', v: 1200 });
    expect(parseCell('R 1,200.00')).toEqual({ kind: 'number', v: 1200 });
    expect(parseCell('R 1 200,50')).toEqual({ kind: 'number', v: 1200.5 });
    expect(parseCell('−R 350.00')).toEqual({ kind: 'number', v: -350 });
    expect(parseCell('12.5%')).toEqual({ kind: 'number', v: 12.5 });
    expect(parseCell('1,234')).toEqual({ kind: 'number', v: 1234 });
  });

  it('reads dates, but not every string with a number in it', () => {
    expect(kind('2026-11-30')).toBe('date');
    expect(kind('2026-11')).toBe('date');
    expect(kind('2026年12月07日')).toBe('date');
    expect(kind('Dec 07, 2026')).toBe('date');
    expect(kind('07 Dec 2026')).toBe('date');
    expect(kind('Masquerade Heights 304')).toBe('text');
    expect(kind('MM-2026-000412')).toBe('text');
    expect(kind('Block 2001')).toBe('text');
  });

  it('orders dates by time, not alphabetically', () => {
    expect(sorted(['Dec 07, 2026', 'Jan 15, 2026', 'Nov 30, 2026'])).toEqual(['Jan 15, 2026', 'Nov 30, 2026', 'Dec 07, 2026']);
  });

  it('orders money by value', () => {
    expect(sorted(['R 15 600.00', 'R 950.00', 'R 2 195.00'])).toEqual(['R 950.00', 'R 2 195.00', 'R 15 600.00']);
  });

  it('orders text naturally and puts empty cells last', () => {
    expect(sorted(['Unit 10', '—', 'Unit 2', 'unit 1'])).toEqual(['unit 1', 'Unit 2', 'Unit 10', '—']);
  });
});
