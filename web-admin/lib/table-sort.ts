/**
 * How a table cell's text sorts: as a date, a number (money, counts,
 * percentages), or text — read from what is on screen, so it works for every
 * table without each page describing its columns.
 *
 * A cell can override this with `data-sort="<value>"` where the shown text is
 * not enough (an icon, a badge whose order is not alphabetical).
 *
 * Pure and tested (table-sort.spec.ts); the DOM side is
 * components/sortable-tables.tsx.
 */
export type SortValue =
  | { kind: 'empty' }
  | { kind: 'date'; v: number }
  | { kind: 'number'; v: number }
  | { kind: 'text'; v: string };

const MONTH = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/i;
const EMPTY = new Set(['', '—', '-', '–', 'n/a', '无']);

export function parseCell(raw: string | null | undefined): SortValue {
  const s = String(raw ?? '').replace(/[\s  ]+/g, ' ').trim();
  if (EMPTY.has(s.toLowerCase())) return { kind: 'empty' };

  // Dates: ISO (2026-11-30, a 2026-11 period), Chinese (2026年12月07日), or a
  // month name with a four-digit year ("07 Dec 2026", "Dec 07, 2026",
  // "November 2026"). Anything else that merely contains a number is not one.
  const iso = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(s);
  if (iso) return { kind: 'date', v: Date.UTC(+iso[1], +iso[2] - 1, iso[3] ? +iso[3] : 1) };
  const zh = /^(\d{4})年(\d{1,2})月(?:(\d{1,2})日)?/.exec(s);
  if (zh) return { kind: 'date', v: Date.UTC(+zh[1], +zh[2] - 1, zh[3] ? +zh[3] : 1) };
  if (s.length <= 32 && MONTH.test(s) && /\b\d{4}\b/.test(s)) {
    const t = Date.parse(s.replace(/(\d)(st|nd|rd|th)\b/, '$1'));
    if (!Number.isNaN(t)) return { kind: 'date', v: t };
  }

  // Numbers: money in any of our formats (R 1 200.00, R 1,200.00, R 1 200,00),
  // negatives (− or -), percentages, plain counts.
  const num = /^([−-])?\s*(?:R|ZAR)?\s*([−-])?\s*([\d][\d ,.]*)\s*%?$/.exec(s);
  if (num) {
    let body = num[3].replace(/ /g, '');
    const lastDot = body.lastIndexOf('.');
    const lastComma = body.lastIndexOf(',');
    if (lastDot >= 0 && lastComma >= 0) {
      const dec = lastDot > lastComma ? '.' : ',';
      body = body.split(dec === '.' ? ',' : '.').join('').replace(',', '.');
    } else if (lastComma >= 0) {
      // "1 200,00" (decimal comma) vs "1,200" (grouping).
      body = /,\d{1,2}$/.test(body) && body.split(',').length === 2 ? body.replace(',', '.') : body.replace(/,/g, '');
    } else if ((body.match(/\./g) ?? []).length > 1) {
      body = body.replace(/\./g, '');
    }
    const v = Number(body);
    if (Number.isFinite(v)) return { kind: 'number', v: num[1] || num[2] ? -v : v };
  }
  return { kind: 'text', v: s };
}

const collator = typeof Intl !== 'undefined' ? new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }) : null;

/** Ascending order. Empty cells always sort last, whichever direction. */
export function compareValues(a: SortValue, b: SortValue): number {
  if (a.kind === 'empty' || b.kind === 'empty') return a.kind === b.kind ? 0 : a.kind === 'empty' ? 1 : -1;
  if (a.kind === b.kind && a.kind !== 'text') return (a.v as number) - (b.v as number);
  const x = a.kind === 'text' ? a.v : String((a as any).v);
  const y = b.kind === 'text' ? b.v : String((b as any).v);
  if (a.kind !== b.kind) {
    // A column mixing numbers and words: numbers first.
    if (a.kind !== 'text' && b.kind === 'text') return -1;
    if (a.kind === 'text' && b.kind !== 'text') return 1;
  }
  return collator ? collator.compare(x, y) : x < y ? -1 : x > y ? 1 : 0;
}

/** `dir` 1 = ascending, -1 = descending; empty cells stay last either way. */
export function compareDirected(a: SortValue, b: SortValue, dir: 1 | -1): number {
  if (a.kind === 'empty' || b.kind === 'empty') return compareValues(a, b);
  return dir * compareValues(a, b);
}
