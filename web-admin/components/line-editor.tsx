'use client';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from './ui';
import { useLocale } from './locale-provider';
import type { MessageKey } from '@shared/i18n';

/**
 * The lines of a once-off invoice or a quote: Item · Description · Qty · Rate
 * · VAT · Net amount. Picking an item from the agency's list fills the
 * description, rate and VAT, all still editable. The API prices the document
 * (invoice-calc.ts); the totals here are a preview at 15%.
 */
export interface LineReading { meterId: string; readingDate: string; reading?: number | null; tariffRate?: number | null; cost?: number | null; estimated?: boolean; previous?: { readingDate: string; reading: number } | null }
/** `reading` set = a meter reading taken on this document: the API prices it from the meter. */
/** `vatType: ''` = not chosen yet. A registered agency must choose per line: residential rent is exempt, fees carry 15%, and a default of either is wrong half the time. */
export interface EditLine { itemCode: string; description: string; quantity: string; rate: string; discount?: string; vatType: VatType | ''; reading?: LineReading; readingNote?: string }
export type VatType = 'standard' | 'zero' | 'exempt' | 'none';
export interface CatalogueItem { id: string; code: string | null; name: string; description: string | null; rate: number; vatType: VatType; active: boolean }

const VAT_RATE = 0.15;

/**
 * Descriptions staff pick from most often. A suggestion list, not a lock:
 * the field still takes any text. Kept in English because the documents the
 * tenant receives are in English.
 */
export const DESCRIPTION_PRESETS = [
  'Rental', 'Rental Income', 'Management Fee', 'Maintenance Fee', 'Repair Maintenance',
  'Electricity', 'Water', 'Sewage', 'Trash charge', 'Security', 'Cleaning', 'Transport', 'Fuel',
  'Advertising', 'Bank Charges', 'Penalty Fee', 'Refund', 'Donation',
] as const;
const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (s: string) => Number(String(s).replace(/\s/g, '').replace(',', '.'));

export const blankLine = (vatRegistered: boolean): EditLine => ({ itemCode: '', description: '', quantity: '1', rate: '', vatType: vatRegistered ? '' : 'none' });

/** A line's net amount, or 0 while it is incomplete. */
export const lineDiscount = (l: EditLine) => { const d = l.discount?.trim() ? num(l.discount) : 0; return Number.isFinite(d) ? d : NaN; };
export const lineNet = (l: EditLine) => {
  const q = num(l.quantity); const r = num(l.rate); const d = lineDiscount(l);
  return Number.isFinite(q) && Number.isFinite(r) && q > 0 && r > 0 && d >= 0 && d < 100 ? round2(q * r * (1 - d / 100)) : 0;
};

export function previewTotals(lines: EditLine[], vatRegistered: boolean) {
  const subtotal = round2(lines.reduce((s, l) => s + lineNet(l), 0));
  const vat = vatRegistered ? round2(lines.filter((l) => l.vatType === 'standard').reduce((s, l) => s + lineNet(l), 0) * VAT_RATE) : 0;
  return { subtotal, vat, total: round2(subtotal + vat) };
}

export const linesComplete = (lines: EditLine[]) => lines.length > 0 && lines.every((l) => l.description.trim() && lineNet(l) > 0 && l.vatType !== '');

export const toPayload = (lines: EditLine[], vatRegistered: boolean) => lines.map((l) => ({
  ...(l.itemCode ? { itemCode: l.itemCode } : {}),
  description: l.description.trim(),
  quantity: num(l.quantity),
  rate: num(l.rate),
  ...(lineDiscount(l) > 0 ? { discountPct: lineDiscount(l) } : {}),
  vatType: !vatRegistered && l.vatType === 'standard' ? 'none' : l.vatType,
  ...(l.reading ? { reading: l.reading } : {}),
}));

/** Stored document lines (API shape) back into editable lines. */
export const fromStored = (stored: any[]): EditLine[] => (stored ?? []).filter((l) => l.kind !== 'tax').map((l) => ({
  itemCode: l.itemCode ?? '', description: l.description ?? '', quantity: String(l.quantity ?? 1),
  rate: String(l.rate ?? l.amount ?? ''), vatType: (l.vatType ?? 'none') as VatType,
  ...(l.discountPct ? { discount: String(l.discountPct) } : {}),
  ...(l.reading ? { reading: l.reading, readingNote: `${l.reading.readingDate}${l.reading.reading != null ? ` · ${l.reading.reading}` : ''}` } : {}),
}));

/** What still stops a document being saved, in words staff can act on. Empty = ready. */
export function lineProblems(lines: EditLine[], t: (k: any, v?: any) => string): string[] {
  const out: string[] = [];
  if (lines.length === 0) out.push(t('lines.problem.none'));
  lines.forEach((l, i) => {
    if (!l.description.trim()) out.push(t('lines.problem.description', { n: i + 1 }));
    else if (!(lineDiscount(l) >= 0 && lineDiscount(l) < 100)) out.push(t('lines.problem.discount', { n: i + 1 }));
    else if (!(lineNet(l) > 0)) out.push(t('lines.problem.amount', { n: i + 1 }));
    if (l.vatType === '') out.push(t('lines.problem.vat', { n: i + 1 }));
  });
  return out;
}

export default function LineEditor({ lines, onChange, items, vatRegistered, max = 30 }: {
  lines: EditLine[]; onChange: (l: EditLine[]) => void; items: CatalogueItem[]; vatRegistered: boolean; max?: number;
}) {
  const { t, money } = useLocale();
  const set = (i: number, patch: Partial<EditLine>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const pick = (i: number, id: string) => {
    // A common description (no rate of its own): fills the description only.
    if (id.startsWith('preset:')) { set(i, { itemCode: '', description: id.slice(7) }); return; }
    const it = items.find((x) => x.id === id);
    if (!it) { set(i, { itemCode: '' }); return; }
    set(i, {
      itemCode: it.code || it.name, description: it.description || it.name, rate: String(it.rate || ''),
      vatType: !vatRegistered && it.vatType === 'standard' ? 'none' : it.vatType,
    });
  };
  const vatOptions: VatType[] = vatRegistered ? ['standard', 'zero', 'exempt'] : ['none', 'zero', 'exempt'];

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm" data-nosort>
          <thead><tr className="text-left text-xs uppercase tracking-wide text-muted">
            <th className="pb-2 pr-2 font-semibold">{t('lines.item')}</th>
            <th className="pb-2 pr-2 font-semibold">{t('lines.description')}</th>
            <th className="w-20 pb-2 pr-2 text-right font-semibold">{t('lines.qty')}</th>
            <th className="w-28 pb-2 pr-2 text-right font-semibold">{t('lines.rate')}</th>
            <th className="w-20 pb-2 pr-2 text-right font-semibold">{t('lines.disc')}</th>
            <th className="w-36 pb-2 pl-3 pr-2 font-semibold">{t('lines.vat')}</th>
            <th className="w-32 pb-2 pr-3 text-right font-semibold">{t('lines.net')}</th>
            <th className="w-10 pb-2"></th>
          </tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} className="align-top">
                <td className="py-1 pr-2">
                  <select className="input" aria-label={t('lines.item')}
                    value={items.find((x) => (x.code || x.name) === l.itemCode)?.id
                      ?? (!l.itemCode && (DESCRIPTION_PRESETS as readonly string[]).includes(l.description) ? `preset:${l.description}` : '')}
                    onChange={(e) => pick(i, e.target.value)}>
                    <option value="">{t('lines.noItem')}</option>
                    {items.some((x) => x.active) && (
                      <optgroup label={t('lines.yourItems')}>
                        {items.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.code ? `${x.code} · ${x.name}` : x.name}</option>)}
                      </optgroup>
                    )}
                    <optgroup label={t('lines.common')}>
                      {DESCRIPTION_PRESETS.map((d) => <option key={d} value={`preset:${d}`}>{d}</option>)}
                    </optgroup>
                  </select>
                </td>
                <td className="py-1 pr-2">
                  <input className="input" list="line-descriptions" value={l.description} maxLength={200} placeholder={t('lines.descriptionHint')} aria-label={t('lines.description')} onChange={(e) => set(i, { description: e.target.value })} />
                  {l.reading && <div className="mt-1 text-xs text-muted">{t('lines.meterLine', { note: l.readingNote ?? l.reading.readingDate })}</div>}
                </td>
                <td className="py-1 pr-2"><input className="input text-right tabular-nums" inputMode="decimal" value={l.quantity} disabled={!!l.reading} title={l.reading ? t('lines.fromMeter') : undefined} aria-label={t('lines.qty')} onChange={(e) => set(i, { quantity: e.target.value })} /></td>
                <td className="py-1 pr-2"><input className="input text-right tabular-nums" inputMode="decimal" value={l.rate} disabled={!!l.reading} title={l.reading ? t('lines.fromMeter') : undefined} placeholder="0.00" aria-label={t('lines.rate')} onChange={(e) => set(i, { rate: e.target.value })} /></td>
                <td className="py-1 pr-2"><input className="input text-right tabular-nums" inputMode="decimal" value={l.discount ?? ''} placeholder="0" aria-label={t('lines.disc')} onChange={(e) => set(i, { discount: e.target.value })} /></td>
                <td className="py-1 pl-3 pr-2">
                  <select className={`input ${l.vatType === '' ? '!border-[color:var(--accent)]' : ''}`} value={l.vatType} aria-label={t('lines.vat')} onChange={(e) => set(i, { vatType: e.target.value as VatType })}>
                    {l.vatType === '' && <option value="" disabled>{t('lines.vat.choose')}</option>}
                    {vatOptions.map((v) => <option key={v} value={v}>{t(`lines.vat.${v}` as MessageKey)}</option>)}
                  </select>
                </td>
                <td className="py-2.5 pr-3 text-right font-semibold tabular-nums text-ink">{money(lineNet(l))}</td>
                <td className="py-1">
                  <button type="button" className="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-black/5 hover:text-danger disabled:opacity-30"
                    disabled={lines.length === 1} onClick={() => onChange(lines.filter((_, j) => j !== i))} aria-label={t('lines.remove')}><Trash2 size={15} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <datalist id="line-descriptions">{DESCRIPTION_PRESETS.map((d) => <option key={d} value={d} />)}</datalist>
      <Button variant="ghost" className="mt-2" disabled={lines.length >= max} onClick={() => onChange([...lines, blankLine(vatRegistered)])}>
        <Plus size={14} /> {t('lines.add')}
      </Button>
    </div>
  );
}

/** Subtotal · VAT · Total, as the document will show them. */
export function LineTotals({ lines, vatRegistered }: { lines: EditLine[]; vatRegistered: boolean }) {
  const { t, money } = useLocale();
  const p = previewTotals(lines, vatRegistered);
  return (
    <div className="text-sm">
      <div className="flex justify-between text-muted"><span>{t('lines.subtotal')}</span><span className="tabular-nums">{money(p.subtotal)}</span></div>
      <div className="flex justify-between text-muted"><span>{t('lines.vatTotal')}</span><span className="tabular-nums">{money(p.vat)}</span></div>
      <div className="mt-1 flex justify-between border-t border-line pt-2 text-base font-bold text-ink"><span>{t('lines.total')}</span><span className="tabular-nums">{money(p.total)}</span></div>
    </div>
  );
}
