'use client';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronDown, ChevronRight, Download, Mail } from 'lucide-react';
import { api, auth } from '@/lib/api';
import { GlassCard, PageHeader, Button, Badge, EmptyState, Segmented, BentoTile, ConfirmModal } from '@/components/ui';
import { useLocale } from '@/components/locale-provider';
import { useStaffAccess } from '@/components/staff-access';
import type { MessageKey } from '@shared/i18n';

type Basis = 'due' | 'month';
const saToday = () => new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);

/**
 * Arrears by tenant: what each tenant owes, aged into six columns, with the
 * credit they hold, their deposit (shown, never subtracted) and when they last
 * paid. Totals reconcile to the dashboard's arrears figure. Filters work over
 * the whole agency's list; the table sorts by any column and prints.
 */
export default function ArrearsByTenantPage() {
  const router = useRouter();
  const { t, money, date } = useLocale();
  const access = useStaffAccess();
  const [ready, setReady] = useState(false);
  const [asAt, setAsAt] = useState(saToday());
  const [basis, setBasis] = useState<Basis>('due');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [property, setProperty] = useState('');
  const [owner, setOwner] = useState('');
  const [min, setMin] = useState('');
  const [former, setFormer] = useState(true);
  const [credits, setCredits] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [remind, setRemind] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (a: string, b: Basis) => {
    setLoading(true); setErr('');
    try { setData(await api.tenantArrears(a, b)); } catch (e: any) { setErr(e.message); } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    if (!auth.get()) { router.replace('/login'); return; }
    setReady(true);
    // eslint-disable-next-line
  }, []);
  useEffect(() => { if (ready && asAt) load(asAt, basis); }, [ready, asAt, basis, load]);

  const labels = useMemo(() => [0, 1, 2, 3, 4, 5].map((i) => t(`arrears.b.${basis}.${i}` as MessageKey)), [basis, t]);

  const options = useMemo(() => {
    const props = new Map<string, string>(); const owners = new Map<string, string>();
    (data?.rows ?? []).forEach((r: any) => r.leases.forEach((l: any) => {
      props.set(l.propertyId, l.propertyName);
      if (l.ownerId) owners.set(l.ownerId, l.ownerName ?? '');
    }));
    const sort = (m: Map<string, string>) => [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
    return { props: sort(props), owners: sort(owners) };
  }, [data]);

  const rows = useMemo(() => {
    const m = Number(min) || 0;
    return (data?.rows ?? []).filter((r: any) =>
      (credits || r.total > 0)
      && (former || !r.former)
      && (!property || r.leases.some((l: any) => l.propertyId === property))
      && (!owner || r.leases.some((l: any) => l.ownerId === owner))
      && Math.abs(r.balance) >= m);
  }, [data, min, credits, former, property, owner]);

  const totals = useMemo(() => rows.reduce((t: any, r: any) => {
    r.buckets.forEach((v: number, i: number) => { t.b[i] += v; });
    t.total += r.total; t.credit += r.credit; t.balance += r.balance; t.deposit += r.deposit;
    return t;
  }, { b: [0, 0, 0, 0, 0, 0], total: 0, credit: 0, balance: 0, deposit: 0 }), [rows]);

  const isToday = asAt === saToday();
  const canRemind = access.can('billing') && isToday;

  const exportCsv = () => {
    const head = [t('arrears.th.tenant'), t('arrears.th.units'), t('arrears.th.property'), t('arrears.th.owner'), ...labels,
      t('arrears.th.total'), t('arrears.th.credit'), t('arrears.th.balance'), t('arrears.th.deposit'), t('arrears.th.lastPaid'), t('arrears.th.lastPaidAmount'), t('arrears.th.former')];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const fix = (n: number) => n.toFixed(2);
    const lines = rows.map((r: any) => [
      r.name ?? '', r.leases.map((l: any) => l.unitLabel).join('; '), [...new Set(r.leases.map((l: any) => l.propertyName))].join('; '),
      [...new Set(r.leases.map((l: any) => l.ownerName).filter(Boolean))].join('; '),
      ...r.buckets.map(fix), fix(r.total), fix(r.credit), fix(r.balance), fix(r.deposit),
      r.lastPayment?.date ?? '', r.lastPayment ? fix(r.lastPayment.amount) : '', r.former ? 'yes' : '',
    ].map(esc).join(','));
    const total = [t('arrears.totals'), '', '', '', ...totals.b.map(fix), fix(totals.total), fix(totals.credit), fix(totals.balance), fix(totals.deposit), '', '', ''].map(esc).join(',');
    // BOM so Excel opens it as UTF-8 (tenant names in Chinese).
    const csv = '﻿' + [head.map(esc).join(','), ...lines, total].join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a'); a.href = url; a.download = `arrears-by-tenant-${asAt}-${basis}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const sendReminder = async () => {
    if (!remind) return;
    setBusy(true); setErr(''); setNote('');
    try {
      const r = await api.remindArrears(remind.tenantId);
      setNote(t('arrears.reminded', { name: remind.name ?? '', amount: money(r.total) }));
      setRemind(null);
      load(asAt, basis);
    } catch (e: any) { setErr(e.message); setRemind(null); } finally { setBusy(false); }
  };

  if (!ready) return null;
  const late = totals.b[2] + totals.b[3] + totals.b[4] + totals.b[5];
  const cols = 14;

  return (
    <div>
      <PageHeader title={t('arrears.title')} subtitle={t('arrears.subtitle')}
        action={<Button variant="ghost" disabled={!data} onClick={exportCsv}><Download size={15} /> {t('arrears.export')}</Button>} />
      {err && <div className="mb-4 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}
      {note && <div className="mb-4 rounded-xl px-3 py-2 text-sm text-brand" style={{ background: 'color-mix(in srgb, var(--brand) 12%, transparent)' }}>{note}</div>}

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <BentoTile tone="amber" value={money(totals.balance)} label={t('arrears.tile.balance')} />
        <BentoTile tone="blue" value={money(late)} label={t('arrears.tile.late', { label: labels[2] })} />
        <BentoTile tone="teal" value={String(rows.filter((r: any) => r.total > 0).length)} label={t('arrears.tile.tenants')} />
        <BentoTile tone="purple" value={money(totals.credit)} label={t('arrears.tile.credits')} />
      </div>

      <GlassCard className="mb-4" data-print-hide>
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <label className="flex flex-col gap-1"><span className="text-xs text-muted">{t('arrears.f.asAt')}</span>
            <input type="date" className="input" value={asAt} max={saToday()} onChange={(e) => setAsAt(e.target.value)} /></label>
          <div className="flex flex-col gap-1"><span className="text-xs text-muted">{t('arrears.f.basis')}</span>
            <Segmented<Basis> label={t('arrears.f.basis')} value={basis} onChange={setBasis}
              options={[{ value: 'due', label: t('arrears.basis.due') }, { value: 'month', label: t('arrears.basis.month') }]} /></div>
          <label className="flex flex-col gap-1"><span className="text-xs text-muted">{t('arrears.f.property')}</span>
            <select className="input" value={property} onChange={(e) => setProperty(e.target.value)}>
              <option value="">{t('arrears.f.all')}</option>
              {options.props.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select></label>
          <label className="flex flex-col gap-1"><span className="text-xs text-muted">{t('arrears.f.owner')}</span>
            <select className="input" value={owner} onChange={(e) => setOwner(e.target.value)}>
              <option value="">{t('arrears.f.all')}</option>
              {options.owners.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select></label>
          <label className="flex flex-col gap-1"><span className="text-xs text-muted">{t('arrears.f.min')}</span>
            <input className="input w-28 tabular-nums" inputMode="decimal" value={min} placeholder="0" onChange={(e) => setMin(e.target.value)} /></label>
          <label className="flex items-center gap-2 pb-2"><input type="checkbox" checked={former} onChange={(e) => setFormer(e.target.checked)} /> {t('arrears.f.former')}</label>
          <label className="flex items-center gap-2 pb-2"><input type="checkbox" checked={credits} onChange={(e) => setCredits(e.target.checked)} /> {t('arrears.f.credits')}</label>
        </div>
        <p className="mt-3 text-xs text-muted">{t(basis === 'due' ? 'arrears.basis.dueHint' : 'arrears.basis.monthHint')} {t('arrears.depositHint')}</p>
      </GlassCard>

      <p className="print-only mb-2 text-xs">{t('arrears.printLine', { asAt: date(asAt), basis: t(`arrears.basis.${basis}` as MessageKey) })}</p>

      <GlassCard className="!p-0 overflow-hidden">
        {loading && <div className="h-0.5 w-full overflow-hidden bg-line"><div className="bar-indeterminate h-full w-2/5 rounded-full bg-brand" /></div>}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-wide text-muted">
              <th className="px-4 py-3 font-semibold">{t('arrears.th.tenant')}</th>
              <th className="px-4 py-3 font-semibold">{t('arrears.th.property')}</th>
              {labels.map((l, i) => <th key={i} className="px-3 py-3 text-right font-semibold">{l}</th>)}
              <th className="px-3 py-3 text-right font-semibold">{t('arrears.th.total')}</th>
              <th className="px-3 py-3 text-right font-semibold">{t('arrears.th.credit')}</th>
              <th className="px-3 py-3 text-right font-semibold">{t('arrears.th.balance')}</th>
              <th className="px-3 py-3 text-right font-semibold">{t('arrears.th.deposit')}</th>
              <th className="px-3 py-3 font-semibold">{t('arrears.th.lastPaid')}</th>
              <th className="px-3 py-3"></th>
            </tr></thead>
            <tbody>
              {rows.map((r: any) => (
                <Fragment key={r.key}>
                  <tr className="border-t border-line align-top hover:bg-black/[0.02]">
                    <td className="px-4 py-3">
                      <button type="button" className="flex items-start gap-1 text-left" onClick={() => setOpen({ ...open, [r.key]: !open[r.key] })} aria-expanded={!!open[r.key]}>
                        {open[r.key] ? <ChevronDown size={14} className="mt-0.5 shrink-0" /> : <ChevronRight size={14} className="mt-0.5 shrink-0" />}
                        <span>
                          <span className="font-medium text-ink">{r.name || t('arrears.noTenant')}</span>
                          {r.former && <span className="ml-2 align-middle"><Badge tone="muted">{t('arrears.former')}</Badge></span>}
                          <span className="block text-xs text-muted">{r.leases.map((l: any) => l.unitLabel).join(', ')}</span>
                        </span>
                      </button>
                    </td>
                    <td className="px-4 py-3 text-muted">{[...new Set(r.leases.map((l: any) => l.propertyName))].join(', ')}</td>
                    {r.buckets.map((v: number, i: number) => (
                      <td key={i} className={`px-3 py-3 text-right tabular-nums ${v > 0 && i >= 3 ? 'font-semibold text-danger' : ''}`}>{v > 0 ? money(v) : '—'}</td>
                    ))}
                    <td className="px-3 py-3 text-right font-semibold tabular-nums text-ink">{money(r.total)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{r.credit > 0 ? money(r.credit) : '—'}</td>
                    <td className="px-3 py-3 text-right font-bold tabular-nums text-ink">{money(r.balance)}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-muted">{r.deposit > 0 ? money(r.deposit) : '—'}</td>
                    <td className="px-3 py-3 text-muted" data-sort={r.lastPayment?.date ?? ''}>
                      {r.lastPayment ? <>{date(r.lastPayment.date)}<span className="block text-xs">{money(r.lastPayment.amount)}</span></> : t('arrears.never')}
                    </td>
                    <td className="px-3 py-3">
                      {canRemind && r.tenantId && r.total > 0 && (
                        <Button variant="ghost" title={r.lastReminderAt ? t('arrears.lastReminder', { date: date(r.lastReminderAt) }) : t('arrears.remind')}
                          aria-label={t('arrears.remind')} onClick={() => setRemind(r)}><Mail size={14} /></Button>
                      )}
                    </td>
                  </tr>
                  {open[r.key] && (
                    <tr className="bg-black/[0.02]">
                      <td colSpan={cols} className="px-10 pb-3 pt-1">
                        <table className="w-full text-xs" data-nosort>
                          <tbody>
                            {r.invoices.map((i: any) => (
                              <tr key={i.id} className="border-t border-line/60">
                                <td className="py-1.5 pr-3 font-mono"><Link href={`/invoices/${i.id}`} className="hover:underline">{i.number || t('common.none')}</Link></td>
                                <td className="py-1.5 pr-3">{i.kind === 'once_off' ? (i.firstLine || t('invoices.kind.once_off')) : t('arrears.rentFor', { period: i.period })}</td>
                                <td className="py-1.5 pr-3 text-muted">{t('arrears.dueOn', { date: date(i.dueDate) })}</td>
                                <td className="py-1.5 pr-3 text-muted">{labels[i.bucket]}</td>
                                <td className="py-1.5 text-right font-semibold tabular-nums">{money(i.outstanding)}</td>
                              </tr>
                            ))}
                            {r.invoices.length === 0 && <tr><td className="py-1.5 text-muted">{t('arrears.creditOnly')}</td></tr>}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
              {data && rows.length === 0 && <tr><td colSpan={cols}><EmptyState>{t('arrears.empty')}</EmptyState></td></tr>}
            </tbody>
            {rows.length > 0 && (
              <tfoot><tr className="border-t-2 border-ink/40 font-bold text-ink">
                <td className="px-4 py-3" colSpan={2}>{t('arrears.totals')} <span className="font-normal text-muted">({rows.length})</span></td>
                {totals.b.map((v: number, i: number) => <td key={i} className="px-3 py-3 text-right tabular-nums">{money(v)}</td>)}
                <td className="px-3 py-3 text-right tabular-nums">{money(totals.total)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{money(totals.credit)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{money(totals.balance)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{money(totals.deposit)}</td>
                <td colSpan={2}></td>
              </tr></tfoot>
            )}
          </table>
        </div>
      </GlassCard>

      <ConfirmModal open={!!remind} onClose={() => setRemind(null)} onConfirm={sendReminder} loading={busy}
        title={t('arrears.remindTitle')}
        message={remind ? t('arrears.remindBody', { name: remind.name ?? '', amount: money(remind.total), count: remind.invoices.length }) + (remind.lastReminderAt ? ` ${t('arrears.lastReminder', { date: date(remind.lastReminderAt) })}` : '') : ''}
        confirmLabel={t('arrears.remind')} />
    </div>
  );
}
