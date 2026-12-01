'use client';

/**
 * The agency dashboard.
 *
 * BUILT ON TOKENS, NOT ON A PALETTE. The previous version painted its tiles
 * with hardcoded pastels (#AFA9EC, #9FE1CB, #B5D4F4), which meant two things:
 * no agency's brand could ever reach them — on a white-label product — and the
 * screen could not follow a theme. Everything here reads --card, --ink,
 * --line, --brand, --danger and --accent, so the same markup is a calm light
 * back office for one deployment and a dark console for another, and an
 * agency's own colour actually shows up.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Check, Loader2, RefreshCw } from 'lucide-react';
import { api, auth } from '@/lib/api';
import { Button, EmptyState, Modal } from '@/components/ui';
import { useLocale } from '@/components/locale-provider';
import { useDeployment } from '@/components/deployment-provider';
import { useStaffAccess } from '@/components/staff-access';
import RecordPaymentModal from '@/components/record-payment';

const thisPeriod = () => new Date().toISOString().slice(0, 7);

/** The calendar month before `period` ("2026-10" -> "2026-09"). */
function previousPeriod(period: string): string {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(Date.UTC(y, (m || 1) - 1, 1));
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}

export default function Dashboard() {
  const router = useRouter();
  const { t, tn, money, number, locale } = useLocale();
  // Recording a payment by hand exists only where no gateway is collecting.
  // The API refuses it anyway; this keeps a button that would 403 off screen.
  const { capabilities } = useDeployment();
  const [payFor, setPayFor] = useState<any>(null);
  const [ready, setReady] = useState(false);
  const [rentRoll, setRentRoll] = useState<any[]>([]);
  const [arrears, setArrears] = useState<any>(null);
  const [period, setPeriod] = useState(thisPeriod());
  const [collection, setCollection] = useState<any>(null);
  const [previous, setPrevious] = useState<any>(null);
  const [portfolio, setPortfolio] = useState<any>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  // Five requests feed the dashboard and the portfolio one is slow on a large
  // book; until they land the tiles would read as zeros, so say it is loading.
  const [loading, setLoading] = useState(true);
  // A bill run is queued, then generated in the background: `run` follows it
  // from the click to the last invoice so the button never looks idle while
  // hundreds of invoices are being written and emailed.
  const access = useStaffAccess();
  const [confirmRun, setConfirmRun] = useState(false);
  const [run, setRun] = useState<null | { period: string; done: number; total: number; amount: number; state: 'running' | 'done' | 'slow' }>(null);

  // Two kinds of figure, loaded separately. The BOOK (rent roll, arrears, the
  // portfolio) does not depend on the month and is the slow part; the MONTH
  // (collected and billed, and last month's for the change) is two small
  // queries. Changing the month used to reload everything — on every
  // keystroke in the month box — so a month change waited on the portfolio.
  const [monthLoading, setMonthLoading] = useState(false);
  const monthSeq = useRef(0);

  const loadMonth = useCallback(async (p: string) => {
    const seq = ++monthSeq.current;
    setMonthLoading(true);
    try {
      // The previous period only works out the change; a brand-new agency has
      // no previous month, and that must not blank the card.
      const [col, prev] = await Promise.all([
        api.collection(p),
        api.collection(previousPeriod(p)).catch(() => null),
      ]);
      if (seq !== monthSeq.current) return; // a newer month was asked for meanwhile
      setCollection(col); setPrevious(prev);
    } catch (e: any) {
      if (seq === monthSeq.current) setErr(e.message);
    } finally {
      if (seq === monthSeq.current) setMonthLoading(false);
    }
  }, []);

  const loadBook = useCallback(async () => {
    setLoading(true);
    try {
      const [rr, ar, port] = await Promise.all([
        api.rentRoll(),
        api.arrears(),
        api.portfolioState().catch(() => null),
      ]);
      setRentRoll(rr); setArrears(ar); setPortfolio(port);
    } catch (e: any) { setErr(e.message); }
    finally { setLoading(false); }
  }, []);

  /** Everything: first open, Refresh, and after a billing run or a payment. */
  const load = useCallback(async () => {
    setErr('');
    await Promise.all([loadBook(), loadMonth(period)]);
  }, [loadBook, loadMonth, period]);

  useEffect(() => {
    if (!auth.get()) { router.replace('/login'); return; }
    setReady(true);
    void loadBook();
  }, [router, loadBook]);

  // The month: only once it is a whole month, and after a short pause, so
  // typing "2026-10" asks once rather than for "2026-1" on the way.
  useEffect(() => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return;
    const h = setTimeout(() => void loadMonth(period), 300);
    return () => clearTimeout(h);
  }, [period, loadMonth]);

  // Leases that a run would bill: the active ones on the rent roll.
  const expected = rentRoll.length;
  const billedCount = Number(collection?.invoices ?? 0);
  const remaining = Math.max(0, expected - billedCount);
  const running = run?.state === 'running' && run.period === period;
  const fullyBilled = expected > 0 && remaining === 0;

  const runBilling = async () => {
    setConfirmRun(false);
    setBusy(true); setErr('');
    const target = period;
    const before = billedCount;
    try {
      await api.runBilling(target, `${target}-07`);
    } catch (e: any) {
      setErr(e.message); setBusy(false);
      return;
    }
    setRun({ period: target, done: before, total: expected, amount: Number(collection?.billed ?? 0), state: 'running' });
    // Poll until every lease has an invoice, or the count stops moving (some
    // leases can be skipped), or three minutes pass — then say which.
    let last = -1, still = 0;
    for (let i = 0; i < 120; i += 1) {
      await new Promise((r) => setTimeout(r, 1500));
      let c: any;
      try { c = await api.collection(target); } catch { continue; }
      const done = Number(c.invoices ?? 0);
      const amount = Number(c.billed ?? 0);
      setRun((r) => (r && r.period === target ? { ...r, done, amount } : r));
      still = done === last ? still + 1 : 0;
      last = done;
      if (done >= expected || (done > before && still >= 6)) {
        setRun((r) => (r && r.period === target ? { ...r, done, amount, state: 'done' } : r));
        setBusy(false);
        void load();
        return;
      }
    }
    setRun((r) => (r && r.period === target ? { ...r, state: 'slow' } : r));
    setBusy(false);
    void load();
  };

  if (!ready) return null;

  const rate = collection ? Number(collection.collectionRate) : 0;
  const collected = collection ? Number(collection.collected) : 0;
  const billed = collection ? Number(collection.billed) : 0;
  const stillOut = Math.max(0, billed - collected);
  const overdueUnits = rentRoll.filter((r) => Number(r.outstanding) > 0).length;

  const prevCollected = previous ? Number(previous.collected) : 0;
  const delta = prevCollected > 0 ? ((collected - prevCollected) / prevCollected) * 100 : null;

  const summary = portfolio?.summary;
  // Every lease ending within 90 days — the units FLAGGED expiring, not only
  // those whose worst state it is (a unit in arrears with a lease about to end
  // still needs renewing). The Leases list it opens uses the same rule.
  const expiring = portfolio?.units
    ? portfolio.units.filter((u: any) => (u.flags ?? []).includes('lease_expiring')).length
    : null;

  // The period is a 'YYYY-MM' string; render it as a month in the reader's own
  // locale rather than showing them the key.
  const periodLabel = (() => {
    const [y, m] = period.split('-').map(Number);
    if (!y || !m) return period;
    return new Date(Date.UTC(y, m - 1, 1))
      .toLocaleDateString(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  })();
  // Any period, as a month in the reader's locale (the run banner can outlive a
  // change to the period field).
  const monthOf = (p: string) => {
    const [y, m] = p.split('-').map(Number);
    if (!y || !m) return p;
    return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  };
  const hour = new Date().getHours();
  const part = hour < 12 ? 'Morning' : hour < 18 ? 'Afternoon' : 'Evening';
  // "Good morning, Thabo" once the name has loaded; the plain greeting until
  // then, and for an account with no name on it.
  const greeting = access.firstName
    ? t(`dashboard.greeting${part}Named` as const, { name: access.firstName })
    : t(`dashboard.greeting${part}` as const);

  // Worst first: the dashboard's job is triage, so the rows with money against
  // them lead. The old one listed in whatever order the query returned.
  const worstFirst = [...rentRoll]
    .sort((a, b) => Number(b.outstanding) - Number(a.outstanding))
    .slice(0, 6);

  // Bars under the tiles: each a ratio the tile's own figure is measured against.
  const pct = (n: number, d: number) => (d > 0 ? Math.max(0, Math.min(100, (n / d) * 100)) : 0);
  const outstandingTotal = arrears ? Number(arrears.total) : 0;
  const leases = rentRoll.length;
  const occupied = summary ? Number(summary.occupied) : 0;
  const units = summary ? Number(summary.units) : 0;

  return (
    <div className="flex flex-col">
      {/* Header: the month, a greeting, the controls. Sample: 24px below. */}
      <div className="mb-6 flex flex-wrap items-start justify-between gap-5">
        <div>
          <p className="eyebrow">{periodLabel}</p>
          <h1 className="mt-1.5 font-heading text-[28px] leading-[1.08] text-ink">{greeting}</h1>
          <p className="mt-1.5 text-[15px] text-muted">{t('dashboard.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            aria-label={t('dashboard.period')}
            className="input !w-32"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            maxLength={7}
            placeholder="YYYY-MM"
          />
          <Button variant="ghost" onClick={() => void load()} aria-label={t('dashboard.refresh')}>
            <RefreshCw size={15} />
          </Button>
          {access.can('billing') && <Button
            variant="primary"
            onClick={() => setConfirmRun(true)}
            loading={running || busy}
            disabled={busy || running || fullyBilled || expected === 0 || !collection}
            title={fullyBilled ? t('dashboard.billing.billedTitle', { month: periodLabel }) : undefined}
          >
            {running
              ? t('dashboard.billing.runningShort')
              : fullyBilled
                ? <><Check size={15} /> {t('dashboard.billing.billed')}</>
                : billedCount > 0
                  ? t('dashboard.billing.remaining', { count: remaining })
                  : t('dashboard.runBilling')}
          </Button>}
        </div>
      </div>

      {err && <div className="mb-3.5 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}

      {loading && !run && (
        <div
          role="status"
          aria-live="polite"
          className="dash-status mb-3.5 rounded-xl border border-line px-4 py-3 text-sm"
          style={{ background: 'color-mix(in srgb, var(--brand) 8%, transparent)' }}
        >
          <span className="text-ink">{t('dashboard.loading', { month: periodLabel })}</span>
          <div className="dash-track mt-2 h-1.5 overflow-hidden rounded-full" style={{ background: 'color-mix(in srgb, var(--ink) 10%, transparent)' }}>
            <div className="bar-indeterminate h-full w-2/5 rounded-full bg-brand" />
          </div>
        </div>
      )}

      {run && (
        <div
          role="status"
          aria-live="polite"
          className="dash-status mb-3.5 rounded-xl border border-line px-4 py-3 text-sm"
          style={{ background: 'color-mix(in srgb, var(--brand) 8%, transparent)' }}
        >
          <div className="flex items-center justify-between gap-3">
            <span className="text-ink">
              {run.state === 'running'
                ? t('dashboard.billing.running', { month: monthOf(run.period), done: run.done, total: run.total })
                : run.state === 'done'
                  ? t('dashboard.billing.done', { month: monthOf(run.period), count: run.done, amount: money(run.amount) })
                  : t('dashboard.billing.slow')}
            </span>
            {run.state !== 'running' && (
              <button type="button" className="text-xs text-muted hover:text-ink" onClick={() => setRun(null)}>{t('dashboard.billing.dismiss')}</button>
            )}
          </div>
          {run.state === 'running' && (
            <div className="dash-track mt-2 h-1.5 overflow-hidden rounded-full" style={{ background: 'color-mix(in srgb, var(--ink) 10%, transparent)' }}>
              <div
                className="h-full rounded-full bg-brand transition-[width] duration-500"
                style={{ width: `${run.total ? Math.min(100, Math.round((run.done / run.total) * 100)) : 0}%` }}
              />
            </div>
          )}
        </div>
      )}

      <Modal
        open={confirmRun}
        onClose={() => setConfirmRun(false)}
        title={t('dashboard.billing.confirmTitle', { month: periodLabel })}
        size="sm"
        footer={<>
          <Button variant="ghost" onClick={() => setConfirmRun(false)}>{t('common.cancel')}</Button>
          <Button onClick={() => void runBilling()}>{t('dashboard.billing.confirm', { count: remaining })}</Button>
        </>}
      >
        <p className="text-sm text-muted">
          {billedCount > 0
            ? t('dashboard.billing.confirmPartial', { done: billedCount, total: expected, month: periodLabel, count: remaining })
            : t('dashboard.billing.confirmBody', { count: remaining })}
        </p>
        {!nearMonth(period) && (
          <p className="mt-3 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{t('dashboard.billing.farMonth', { month: periodLabel })}</p>
        )}
      </Modal>

      {/* Four tiles. Sample: 14px gap, 14px below. */}
      <div className="mb-3.5 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <Tile
          label={t('dashboard.collectedFor', { period })}
          value={money(collected)}
          note={delta !== null
            ? <><span style={{ color: 'var(--success)', fontWeight: 700 }}>{delta >= 0 ? '▲' : '▼'} {Math.abs(delta).toFixed(1)}%</span>{' '}
                {t('dashboard.deltaOnPrevious', { pct: '', period: previousPeriod(period) }).trim()}</>
            : t('dashboard.ofBilled', { amount: money(billed) })}
          fill={pct(collected, billed)}
          loading={monthLoading}
        />
        <Tile
          label={t('dashboard.outstandingTotal')}
          value={money(outstandingTotal)}
          note={tn('dashboard.arrears', overdueUnits)}
          fill={pct(outstandingTotal, Math.max(billed, outstandingTotal))}
          tone="warn"
        />
        <Tile
          label={t('dashboard.expiringSoon')}
          value={expiring === null ? '—' : number(expiring)}
          note={t('dashboard.leasesToRenew')}
          fill={pct(Number(expiring ?? 0), leases)}
          href={access.can('leases') ? '/leases?expiring=90' : undefined}
        />
        <Tile
          label={t('dashboard.openJobs')}
          value={summary ? number(summary.openTickets) : '—'}
          note={t('dashboard.activeLeasesNote', { count: number(leases) })}
          fill={pct(summary ? Number(summary.openTickets) : 0, leases)}
          href={access.can('properties') ? '/maintenance' : undefined}
        />
      </div>

      {/* Rent roll beside the rail. Sample: 1.55fr / 1fr, 14px gap. */}
      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[1.55fr_1fr] lg:items-start">
        <section className="glass min-w-0 p-5">
          <div className="mb-3.5 flex items-center justify-between gap-3.5">
            <h2 className="font-heading text-[17px] tracking-[-0.02em] text-ink">{t('dashboard.rentRoll')}</h2>
            <a href="/leases" className="btn btn-ghost !h-8 !px-3.5 !text-[12.5px]">
              {t('dashboard.allLeases', { count: number(leases) })}
            </a>
          </div>
          {worstFirst.length === 0 ? (
            <EmptyState>{t('dashboard.noLeases')}</EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse tabular-nums">
                <thead>
                  <tr>
                    <th scope="col" className="dash-th">{t('dashboard.th.unit')}</th>
                    <th scope="col" className="dash-th">{t('dashboard.th.tenant')}</th>
                    <th scope="col" className="dash-th text-right">{t('dashboard.th.rent')}</th>
                    <th scope="col" className="dash-th text-right">{t('dashboard.th.outstanding')}</th>
                    <th scope="col" className="dash-th text-right">{t('dashboard.th.status')}</th>
                    {capabilities.manualPayments && <th scope="col" className="dash-th" />}
                  </tr>
                </thead>
                <tbody>
                  {worstFirst.map((r) => {
                    const owing = Number(r.outstanding) > 0;
                    return (
                      <tr key={r.lease_id} className="dash-tr">
                        <td className="dash-td">
                          <b className="font-bold text-ink">{r.unit}</b>
                          {/* The property under the unit, as in the sample — but not
                              where the unit label already starts with it. */}
                          {r.property_name && !String(r.unit).startsWith(r.property_name) && (
                            <small className="block text-[12px] text-muted">{r.property_name}</small>
                          )}
                        </td>
                        <td className="dash-td">{r.tenant_name || '—'}</td>
                        <td className="dash-td dash-num">{number(Number(r.rent_amount))}</td>
                        <td className="dash-td dash-num">{owing ? number(Number(r.outstanding)) : '—'}</td>
                        <td className="dash-td text-right">
                          <span className={owing ? 'dash-pill dash-pill-warn' : 'dash-pill dash-pill-ok'}>
                            {owing ? t('dashboard.status.owing') : t('dashboard.status.paid')}
                          </span>
                        </td>
                        {capabilities.manualPayments && (
                          <td className="dash-td text-right">
                            {owing && (
                              <Button variant="ghost" className="dash-pay" onClick={() => setPayFor(r)}>{t('payment.record')}</Button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <aside className="flex min-w-0 flex-col gap-3.5">
          <section className="glass p-5">
            <h2 className="mb-3.5 font-heading text-[17px] tracking-[-0.02em] text-ink">{t('dashboard.occupancy')}</h2>
            <div className="flex items-center gap-[18px]">
              <OccupancyRing pctValue={summary ? Number(summary.occupancyRate) : 0} />
              <div className="text-[13.5px]">
                <p><b className="dash-fig">{number(occupied)}</b> {t('dashboard.occupiedLabel')}</p>
                <p className="mt-1"><b className="dash-fig">{number(Math.max(0, units - occupied))}</b> {t('dashboard.vacantLabel')}</p>
                <p className="mt-2 text-[12.5px] text-muted">
                  {summary ? t('dashboard.occupiedOf', { occupied: number(occupied), total: number(units) }) : '—'}
                </p>
              </div>
            </div>
          </section>

          {arrears && (
            <section className="glass p-5">
              <div className="mb-3.5 flex items-baseline justify-between gap-3">
                <h2 className="font-heading text-[17px] tracking-[-0.02em] text-ink">{t('dashboard.outstandingByAge')}</h2>
                <span className="dash-fig text-[13px]">{money(outstandingTotal)}</span>
              </div>
              <AgeingRows arrears={arrears} />
            </section>
          )}
        </aside>
      </div>

      <RecordPaymentModal
        row={payFor}
        onClose={() => setPayFor(null)}
        onRecorded={() => { setPayFor(null); void load(); }}
      />
    </div>
  );
}

/** Sample tile: micro-label, 30px figure, one-line note, ratio bar. */
function Tile({ label, value, note, fill, tone, href, loading }: {
  label: string; value: string; note?: React.ReactNode; fill: number; tone?: 'warn';
  /** Where the figure's list lives. The whole tile becomes the link. */
  href?: string;
  /** The figure is being fetched: a spinner by the label, the old figure dimmed. */
  loading?: boolean;
}) {
  const body = (
    <>
      <p className="eyebrow mb-2.5 flex items-center gap-1.5" aria-busy={loading || undefined}>
        {label}
        {loading && <Loader2 size={13} className="animate-spin text-brand motion-reduce:animate-none" aria-hidden />}
      </p>
      <div className={`dash-fig text-[30px] leading-[1.05] tracking-[-0.035em] transition-opacity ${loading ? 'opacity-40' : ''}`}>{value}</div>
      {note && <div className="mt-1.5 text-[12.5px] text-muted">{note}</div>}
      <div className="mt-3 h-1.5 overflow-hidden rounded-full" style={{ background: 'color-mix(in srgb, var(--ink) 8%, transparent)' }}>
        <i className="block h-full rounded-full" style={{
          width: `${fill}%`,
          background: tone === 'warn'
            ? '#C8873F'
            : 'linear-gradient(90deg, color-mix(in srgb, var(--brand) 70%, white), var(--brand))',
        }} />
      </div>
    </>
  );
  return href
    ? <Link href={href} className="glass tile-link block p-5">{body}</Link>
    : <div className="glass p-5">{body}</div>;
}

/** Sample ring: 104px, 78px centre, the figure inside. */
function OccupancyRing({ pctValue }: { pctValue: number }) {
  const p = Math.max(0, Math.min(100, pctValue));
  return (
    <div className="grid h-[104px] w-[104px] flex-none place-items-center rounded-full"
      style={{ background: `conic-gradient(var(--brand) 0 ${p}%, color-mix(in srgb, var(--ink) 7%, transparent) 0)` }}>
      <span className="dash-fig grid h-[78px] w-[78px] place-items-center rounded-full text-[20px]"
        style={{ background: 'var(--card)' }}>
        {Math.round(p)}%
      </span>
    </div>
  );
}

/**
 * Ageing as rows: band, bar, amount on one line, which is the order the
 * question is asked in. Sample: 13px rows, 7px track, 11px gap.
 */
function AgeingRows({ arrears }: { arrears: any }) {
  const { t, money } = useLocale();
  const data = [
    { key: 'dashboard.aging.notYetDue', value: Number(arrears.notYetDue), fill: 'var(--success)' },
    { key: 'dashboard.aging.0-30', value: Number(arrears['0-30']), fill: 'var(--brand)' },
    { key: 'dashboard.aging.31-60', value: Number(arrears['31-60']), fill: '#C8873F' },
    { key: 'dashboard.aging.61-90', value: Number(arrears['61-90']), fill: 'color-mix(in srgb, #C8873F 50%, var(--danger))' },
    { key: 'dashboard.aging.90plus', value: Number(arrears['90+']), fill: 'var(--danger)' },
  ] as const;
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div className="flex flex-col gap-[11px]">
      {data.map((d) => (
        <div key={d.key} className="grid grid-cols-[84px_1fr_auto] items-center gap-3 text-[13px]">
          <span className="text-muted">{t(d.key)}</span>
          <span className="h-[7px] overflow-hidden rounded-full" style={{ background: 'color-mix(in srgb, var(--ink) 7%, transparent)' }}>
            <i className="block h-full rounded-full" style={{ width: `${(d.value / max) * 100}%`, background: d.fill }} />
          </span>
          <b className="dash-fig text-[13px] font-bold">{d.value > 0 ? money(d.value) : '—'}</b>
        </div>
      ))}
    </div>
  );
}

/**
 * This month or next: the months an agency normally bills. Anything else gets
 * a warning in the confirmation, because a typo in the period field invoices
 * and emails every tenant for the wrong month.
 */
function nearMonth(period: string): boolean {
  const [y, m] = period.split('-').map(Number);
  if (!y || !m) return false;
  const now = new Date();
  const diff = (y - now.getFullYear()) * 12 + (m - 1 - now.getMonth());
  return diff === 0 || diff === 1;
}
