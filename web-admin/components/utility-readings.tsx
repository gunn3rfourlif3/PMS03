'use client';
import { useEffect, useState } from 'react';
import { Gauge, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { Button } from './ui';
import { useLocale } from './locale-provider';
import type { EditLine, VatType } from './line-editor';
import type { MessageKey } from '@shared/i18n';

/**
 * Meter readings taken straight onto a new invoice or quote. Lists the meters
 * on the lease's unit with their last reading; staff type today's reading and
 * the tariff (or, for an unmetered service, the period's cost) and add it as a
 * line. The API prices it from the meter, and an invoice captures the reading
 * — linked to itself, so the monthly run never bills it twice. A quote holds
 * the reading until it is converted.
 */
const KIND_EN: Record<string, string> = { electricity: 'Electricity', water: 'Water', gas: 'Gas', sewerage: 'Sewage', refuse: 'Refuse' };
const saToday = () => new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);
const num = (s: string) => (String(s).trim() === '' ? NaN : Number(String(s).replace(/\s/g, '').replace(',', '.')));
const round2 = (n: number) => Math.round(n * 100) / 100;

interface Meter {
  id: string; kind: string; label: string | null; serial: string | null; metered: boolean; uom: string; multiplier: number;
  lastDate: string | null; lastReading: number | null; lastTariff: number | null; lastCost: number | null; lastUnbilled: boolean;
}
interface Draft { date: string; reading: string; tariff: string; cost: string; estimated: boolean; prevDate: string; prevReading: string }

export default function UtilityReadings({ leaseId, lines, onAdd, vatRegistered }: {
  leaseId: string; lines: EditLine[]; onAdd: (line: EditLine) => void; vatRegistered: boolean;
}) {
  const { t, money, date, number } = useLocale();
  const [meters, setMeters] = useState<Meter[] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [err, setErr] = useState('');

  const [newKind, setNewKind] = useState('electricity');
  const [newLabel, setNewLabel] = useState('');
  const [adding, setAdding] = useState(false);
  const [reload, setReload] = useState(0);
  const addMeter = async () => {
    setAdding(true); setErr('');
    try { await api.addLeaseMeter(leaseId, { kind: newKind, label: newLabel }); setNewLabel(''); setReload((n) => n + 1); }
    catch (e: any) { setErr(e.message); } finally { setAdding(false); }
  };

  useEffect(() => {
    setErr('');
    api.invoiceLeaseMeters(leaseId).then((ms: Meter[]) => {
      setMeters(ms);
      setDrafts(Object.fromEntries(ms.map((m) => [m.id, { date: saToday(), reading: '', tariff: m.lastTariff ? String(m.lastTariff) : '', cost: '', estimated: false, prevDate: '', prevReading: '' }])));
    }).catch((e) => setErr(e.message));
  }, [leaseId, reload]);

  if (!meters) return err ? <div className="text-sm text-danger">{err}</div> : <div className="text-sm text-muted">{t('readings.loading')}</div>;

  // A unit with no meter, or missing one: add it here rather than sending
  // staff to Utilities in the middle of an invoice.
  const addForm = (
    <div className="flex flex-wrap items-end gap-2 rounded-xl border border-dashed border-line p-3 text-sm">
      <label className="flex flex-col gap-1 text-xs text-muted">{t('readings.newMeter')}
        <select className="input" value={newKind} onChange={(e) => setNewKind(e.target.value)}>
          {['electricity', 'water', 'gas', 'sewerage', 'refuse'].map((k) => <option key={k} value={k}>{t(`readings.kind.${k}` as MessageKey)}</option>)}
        </select></label>
      <label className="flex flex-col gap-1 text-xs text-muted">{t('readings.meterLabel')}
        <input className="input w-44" value={newLabel} maxLength={60} placeholder={t('readings.meterLabelHint')} onChange={(e) => setNewLabel(e.target.value)} /></label>
      <Button variant="ghost" loading={adding} onClick={addMeter}><Plus size={14} /> {t('readings.addMeter')}</Button>
    </div>
  );

  const used = new Set(lines.map((l) => l.reading?.meterId).filter(Boolean));
  const set = (id: string, patch: Partial<Draft>) => setDrafts({ ...drafts, [id]: { ...drafts[id], ...patch } });

  return (
    <div className="space-y-3">
      {err && <div className="text-sm text-danger">{err}</div>}
      {meters.length === 0 && <div className="text-sm text-muted">{t('readings.noMeters')}</div>}
      {meters.map((m) => {
        const d = drafts[m.id];
        if (!d) return null;
        const added = used.has(m.id);
        const reading = num(d.reading);
        const tariff = num(d.tariff);
        const cost = num(d.cost);
        // No reading on record yet: staff type the previous reading as well.
        const firstReading = m.metered && m.lastReading === null;
        const prevReading = firstReading ? num(d.prevReading) : m.lastReading;
        const prevOk = !firstReading || (Number.isFinite(prevReading as number) && /^\d{4}-\d{2}-\d{2}$/.test(d.prevDate) && d.prevDate < d.date);
        const consumption = m.metered && prevOk && prevReading !== null && Number.isFinite(prevReading) && Number.isFinite(reading) && reading >= (prevReading as number)
          ? Math.round((reading - (prevReading as number)) * (m.multiplier || 1) * 1000) / 1000 : null;
        const amount = m.metered
          ? (consumption !== null && Number.isFinite(tariff) && tariff > 0 ? round2(consumption * tariff) : null)
          : (Number.isFinite(cost) && cost > 0 ? round2(cost) : null);
        const behind = !!m.lastDate && d.date <= m.lastDate;
        const ready = !added && !behind && amount !== null && amount > 0;
        const name = t(`readings.kind.${m.kind}` as MessageKey);

        const add = () => {
          const period = d.date.slice(0, 7);
          const what = KIND_EN[m.kind] ?? m.kind;
          onAdd({
            itemCode: '',
            description: m.metered ? `${what} ${period} (${consumption ?? 0} ${m.uom})` : `${what} ${period}`,
            quantity: m.metered && Number.isFinite(tariff) && tariff > 0 ? String(consumption) : '1',
            rate: m.metered ? String(tariff) : String(cost),
            vatType: (vatRegistered ? 'standard' : 'none') as VatType,
            reading: {
              meterId: m.id, readingDate: d.date, estimated: d.estimated,
              ...(m.metered ? { reading, tariffRate: tariff } : { cost }),
              ...(firstReading ? { previous: { readingDate: d.prevDate, reading: prevReading as number } } : {}),
            },
            readingNote: m.metered ? `${date(d.date)} · ${number(prevReading ?? 0)} → ${number(reading)} ${m.uom}` : date(d.date),
          });
        };

        return (
          <div key={m.id} className="rounded-xl border border-line p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
              <div className="flex items-center gap-2 font-medium text-ink"><Gauge size={15} /> {name}{m.label ? ` · ${m.label}` : ''}{m.serial ? <span className="text-xs text-muted">#{m.serial}</span> : null}</div>
              <div className="text-xs text-muted">
                {m.lastDate
                  ? t('readings.last', { value: m.metered ? `${number(m.lastReading ?? 0)} ${m.uom}` : money(m.lastCost ?? 0), date: date(m.lastDate) })
                  : t('readings.none')}
              </div>
            </div>
            {firstReading && <p className="mb-2 text-xs text-muted">{t('readings.firstReading')}</p>}
            {(
              <div className="flex flex-wrap items-end gap-2 text-sm">
                {firstReading && (
                  <>
                    <label className="flex flex-col gap-1 text-xs text-muted">{t('readings.prevDate')}
                      <input type="date" className="input" value={d.prevDate} max={d.date} onChange={(e) => set(m.id, { prevDate: e.target.value })} /></label>
                    <label className="flex flex-col gap-1 text-xs text-muted">{t('readings.prevReading', { uom: m.uom })}
                      <input className="input w-32 text-right tabular-nums" inputMode="decimal" value={d.prevReading} onChange={(e) => set(m.id, { prevReading: e.target.value })} /></label>
                  </>
                )}
                <label className="flex flex-col gap-1 text-xs text-muted">{t('readings.date')}
                  <input type="date" className="input" value={d.date} min={m.lastDate ?? undefined} max={saToday()} onChange={(e) => set(m.id, { date: e.target.value })} /></label>
                {m.metered ? (
                  <>
                    <label className="flex flex-col gap-1 text-xs text-muted">{t('readings.reading', { uom: m.uom })}
                      <input className="input w-32 text-right tabular-nums" inputMode="decimal" value={d.reading} onChange={(e) => set(m.id, { reading: e.target.value })} /></label>
                    <label className="flex flex-col gap-1 text-xs text-muted">{t('readings.tariff', { uom: m.uom })}
                      <input className="input w-28 text-right tabular-nums" inputMode="decimal" value={d.tariff} onChange={(e) => set(m.id, { tariff: e.target.value })} /></label>
                  </>
                ) : (
                  <label className="flex flex-col gap-1 text-xs text-muted">{t('readings.cost')}
                    <input className="input w-32 text-right tabular-nums" inputMode="decimal" value={d.cost} onChange={(e) => set(m.id, { cost: e.target.value })} /></label>
                )}
                <label className="flex items-center gap-1 pb-2 text-xs text-muted"><input type="checkbox" checked={d.estimated} onChange={(e) => set(m.id, { estimated: e.target.checked })} /> {t('readings.estimated')}</label>
                <div className="ml-auto pb-2 text-right text-xs text-muted">
                  {consumption !== null && <div>{t('readings.usage', { value: `${number(consumption)} ${m.uom}` })}</div>}
                  {amount !== null && <div className="text-sm font-semibold text-ink">{money(amount)}</div>}
                </div>
                <Button variant="ghost" disabled={!ready} onClick={add}><Plus size={14} /> {added ? t('readings.added') : t('readings.add')}</Button>
              </div>
            )}
            {behind && <p className="mt-1 text-xs text-danger">{t('readings.behind')}</p>}
            {m.metered && Number.isFinite(reading) && prevReading !== null && Number.isFinite(prevReading) && reading < (prevReading as number) && <p className="mt-1 text-xs text-danger">{t('readings.lower')}</p>}
            {m.lastUnbilled && <p className="mt-1 text-xs text-muted">{t('readings.unbilled')}</p>}
          </div>
        );
      })}
      {addForm}
    </div>
  );
}
