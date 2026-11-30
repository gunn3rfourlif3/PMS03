'use client';
import { useEffect } from 'react';
import { compareDirected, parseCell } from '@/lib/table-sort';

/**
 * Every table in the app sorts by clicking a column header: ascending, then
 * descending, then back to the order the page gave. Keyboard too: Tab to a
 * header, Enter or Space.
 *
 * One component for all tables rather than a change to each of them: it finds
 * tables as they appear, reads the cells' text (lib/table-sort.ts decides
 * whether that is a date, an amount or words) and reorders the rows in place.
 * React keeps working on rows that have moved — it addresses them by node, not
 * by position — and when it adds or removes rows the sort is applied again.
 *
 * It marks headers with data attributes only (data-sortable, aria-sort,
 * tabindex), never classes or children, so React never overwrites or trips over
 * them.
 *
 * Opt out: `data-nosort` on the table, or on a single header.
 * Override a cell's value: `data-sort="…"` on the cell.
 * A row that spans the table (an empty state, an expanded detail row) is not a
 * row of data: it stays attached to the row above it, or at the end.
 *
 * Paged lists sort the rows on the current page.
 */
type State = { col: number; dir: 1 | -1 };
const state = new WeakMap<HTMLTableElement, State>();
const watched = new WeakMap<HTMLTableSectionElement, MutationObserver>();
let seq = 0;

const headerRow = (table: HTMLTableElement): HTMLTableRowElement | null => {
  const head = table.tHead;
  return head && head.rows.length ? head.rows[head.rows.length - 1] : null;
};

/** Column index of a header, counting colspans. */
function columnOf(th: HTMLTableCellElement): number {
  let i = 0;
  let c = th.previousElementSibling as HTMLTableCellElement | null;
  while (c) { i += c.colSpan || 1; c = c.previousElementSibling as HTMLTableCellElement | null; }
  return i;
}

function cellAt(row: HTMLTableRowElement, col: number): HTMLTableCellElement | null {
  let i = 0;
  for (const cell of Array.from(row.cells)) {
    if (col >= i && col < i + (cell.colSpan || 1)) return cell;
    i += cell.colSpan || 1;
  }
  return null;
}

function cellText(cell: HTMLTableCellElement | null): string {
  if (!cell) return '';
  if (cell.dataset.sort !== undefined) return cell.dataset.sort;
  const text = (cell.textContent ?? '').trim();
  if (text) return text;
  const field = cell.querySelector('input, select, textarea') as HTMLInputElement | null;
  return field?.value ?? '';
}

const sortableTable = (t: HTMLTableElement) => !t.hasAttribute('data-nosort') && !t.closest('[data-nosort]');

function decorate(root: ParentNode) {
  root.querySelectorAll('table').forEach((table) => {
    if (!sortableTable(table)) return;
    const row = headerRow(table);
    if (!row) return;
    Array.from(row.cells).forEach((th) => {
      if (th.tagName !== 'TH' || th.hasAttribute('data-sortable') || th.hasAttribute('data-nosort')) return;
      if (!(th.textContent ?? '').trim()) return; // action columns have no heading
      th.setAttribute('data-sortable', '');
      if (!th.hasAttribute('aria-sort')) th.setAttribute('aria-sort', 'none');
      if (!th.hasAttribute('tabindex')) th.tabIndex = 0;
    });
  });
}

/** Rows grouped with the spanning rows that belong to them. */
function groups(tbody: HTMLTableSectionElement, columns: number) {
  const out: { lead: HTMLTableRowElement | null; rows: HTMLTableRowElement[] }[] = [];
  for (const r of Array.from(tbody.rows)) {
    const spanning = r.cells.length === 1 && (r.cells[0].colSpan || 1) > 1 && columns > 1;
    if (spanning && out.length) out[out.length - 1].rows.push(r);
    else out.push({ lead: spanning ? null : r, rows: [r] });
  }
  return out;
}

function apply(table: HTMLTableElement) {
  const s = state.get(table);
  const head = headerRow(table);
  if (!head) return;
  const columns = Array.from(head.cells).reduce((n, c) => n + (c.colSpan || 1), 0);
  for (const tbody of Array.from(table.tBodies)) {
    const gs = groups(tbody, columns);
    // Remember the page's own order the first time a row is seen.
    gs.forEach((g) => { if (g.lead && !g.lead.dataset.sortIx) g.lead.dataset.sortIx = String(++seq); });
    const data = gs.filter((g) => g.lead);
    const rest = gs.filter((g) => !g.lead); // empty state etc.: stays last
    const keyed = data.map((g) => ({ g, v: s ? parseCell(cellText(cellAt(g.lead!, s.col))) : null }));
    keyed.sort((a, b) => {
      const ix = Number(a.g.lead!.dataset.sortIx) - Number(b.g.lead!.dataset.sortIx);
      if (!s) return ix;
      return compareDirected(a.v!, b.v!, s.dir) || ix;
    });
    const order = [...keyed.map((k) => k.g), ...rest].flatMap((g) => g.rows);
    if (order.every((r, i) => tbody.rows[i] === r)) continue;
    const obs = watched.get(tbody);
    obs?.disconnect();
    order.forEach((r) => tbody.appendChild(r));
    obs?.takeRecords();
    if (obs) observeBody(tbody, obs);
  }
  Array.from(head.cells).forEach((th) => {
    if (!th.hasAttribute('data-sortable')) return;
    th.setAttribute('aria-sort', s && columnOf(th) === s.col ? (s.dir === 1 ? 'ascending' : 'descending') : 'none');
  });
}

function observeBody(tbody: HTMLTableSectionElement, obs: MutationObserver) {
  obs.observe(tbody, { childList: true, subtree: true, characterData: true });
}

function watch(table: HTMLTableElement) {
  for (const tbody of Array.from(table.tBodies)) {
    if (watched.has(tbody)) continue;
    let pending = false;
    const obs = new MutationObserver(() => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => { pending = false; if (state.has(table)) apply(table); });
    });
    watched.set(tbody, obs);
    observeBody(tbody, obs);
  }
}

function toggle(th: HTMLTableCellElement) {
  const table = th.closest('table') as HTMLTableElement | null;
  if (!table || !sortableTable(table)) return;
  const col = columnOf(th);
  const cur = state.get(table);
  // ascending → descending → the page's own order
  if (!cur || cur.col !== col) state.set(table, { col, dir: 1 });
  else if (cur.dir === 1) state.set(table, { col, dir: -1 });
  else state.delete(table);
  watch(table);
  apply(table);
}

export default function SortableTables() {
  useEffect(() => {
    decorate(document);
    let pending = false;
    const bodyObs = new MutationObserver(() => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => { pending = false; decorate(document); });
    });
    bodyObs.observe(document.body, { childList: true, subtree: true });

    const header = (e: Event) => (e.target as Element | null)?.closest?.('th[data-sortable]') as HTMLTableCellElement | null;
    const onClick = (e: MouseEvent) => {
      const th = header(e);
      // A control inside a heading (a checkbox, a link) keeps its own click.
      if (!th || (e.target as Element).closest('button, a, input, select, label')) return;
      toggle(th);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const th = header(e);
      if (!th || e.target !== th) return;
      e.preventDefault();
      toggle(th);
    };
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      bodyObs.disconnect();
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, []);
  return null;
}
