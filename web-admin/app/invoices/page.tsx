'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Plus, Search, Send, FileText, Printer } from 'lucide-react';
import { api, auth } from '@/lib/api';
import { GlassCard, PageHeader, Button, Badge, EmptyState, Segmented } from '@/components/ui';
import { useLocale } from '@/components/locale-provider';
import Pager from '@/components/pager';
import BillToModal from '@/components/bill-to-modal';
import type { MessageKey } from '@shared/i18n';

type Kind = '' | 'monthly' | 'once_off';
type Status = '' | 'open' | 'paid' | 'void';
const STATUSES = ['issued', 'partly_paid', 'paid', 'overdue', 'void'] as const;
const tone = (s: string): 'success' | 'brand' | 'muted' | 'danger' =>
  s === 'paid' ? 'success' : s === 'void' ? 'muted' : s === 'overdue' ? 'danger' : 'brand';

/**
 * Tenant invoices: every rent invoice the bill run issued and every once-off
 * invoice staff issued, newest first, each with its document and a resend.
 */
export default function InvoicesPage() {
  const router = useRouter();
  const { t, money, date } = useLocale();
  const [ready, setReady] = useState(false);
  const [kind, setKind] = useState<Kind>('');
  const [status, setStatus] = useState<Status>('');
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<{ rows: any[]; total: number; limit: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  // Commercial leases whose VAT invoices lack the tenant's billing address.
  const [gaps, setGaps] = useState<any[]>([]);
  const [showGaps, setShowGaps] = useState(false);
  const [billFor, setBillFor] = useState<string | null>(null);
  const loadGaps = useCallback(() => { api.billingGaps().then(setGaps).catch(() => setGaps([])); }, []);
  const seq = useRef(0);

  const load = useCallback(async (o: { kind: Kind; status: Status; q: string; offset: number }) => {
    const mine = ++seq.current;
    setLoading(true); setErr('');
    try {
      const r = await api.invoices({ ...o, limit: 50 });
      if (mine === seq.current) setData(r);
    } catch (e: any) { if (mine === seq.current) setErr(e.message); }
    finally { if (mine === seq.current) setLoading(false); }
  }, []);

  useEffect(() => {
    if (!auth.get()) { router.replace('/login'); return; }
    setReady(true);
    loadGaps();
    // eslint-disable-next-line
  }, []);

  // Typing searches after a pause, not on every key.
  useEffect(() => {
    if (!ready) return;
    const h = setTimeout(() => load({ kind, status, q, offset }), q ? 300 : 0);
    return () => clearTimeout(h);
  }, [ready, kind, status, q, offset, load]);

  const resend = async (row: any) => {
    setBusy(row.id); setErr(''); setNote('');
    try {
      const r = await api.resendInvoice(row.id);
      setNote(r.queued ? t('invoices.resent', { number: row.number }) : t('invoices.noTenant'));
    } catch (e: any) { setErr(e.message); } finally { setBusy(''); }
  };

  if (!ready) return null;
  const statusLabel = (s: string) => (STATUSES as readonly string[]).includes(s) ? t(`invoices.status.${s}` as MessageKey) : s;

  return (
    <div>
      <PageHeader title={t('invoices.title')} subtitle={t('invoices.subtitle')}
        action={<><Link href="/receipts"><Button variant="ghost">{t('receipts.title')}</Button></Link><Link href="/invoices/items"><Button variant="ghost">{t('items.manage')}</Button></Link><Link href="/invoices/new"><Button><Plus size={16} /> {t('invoices.new')}</Button></Link></>} />
      {err && <div className="mb-4 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}
      {gaps.length > 0 && (
        <div className="mb-4 rounded-xl border px-4 py-3 text-sm" style={{ borderColor: '#E6C9B8', background: '#FCF1EA', color: '#7A3B12' }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{t('billTo.gaps', { count: gaps.length })}</span>
            <button type="button" className="font-semibold underline" onClick={() => setShowGaps((v) => !v)}>{showGaps ? t('billTo.hide') : t('billTo.show')}</button>
          </div>
          {showGaps && (
            <ul className="mt-2 flex flex-col gap-1">
              {gaps.map((g) => (
                <li key={g.leaseId} className="flex flex-wrap items-center justify-between gap-2">
                  <span><b>{g.unitLabel}</b>{g.tenantName ? ` · ${g.tenantName}` : ''}</span>
                  <button type="button" className="font-semibold underline" onClick={() => setBillFor(g.leaseId)}>{t('billTo.add')}</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <BillToModal leaseId={billFor} onClose={() => setBillFor(null)} onSaved={loadGaps} />
      {note && <div className="mb-4 rounded-xl px-3 py-2 text-sm text-brand" style={{ background: 'color-mix(in srgb, var(--brand) 12%, transparent)' }}>{note}</div>}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented<Kind> label={t('invoices.filter.kind')} value={kind} onChange={(v) => { setKind(v); setOffset(0); }}
          options={[{ value: '', label: t('invoices.filter.all') }, { value: 'monthly', label: t('invoices.kind.monthly') }, { value: 'once_off', label: t('invoices.kind.once_off') }]} />
        <Segmented<Status> label={t('invoices.filter.status')} value={status} onChange={(v) => { setStatus(v); setOffset(0); }}
          options={[{ value: '', label: t('invoices.filter.all') }, { value: 'open', label: t('invoices.filter.open') }, { value: 'paid', label: t('invoices.status.paid') }, { value: 'void', label: t('invoices.status.void') }]} />
        <label className="relative ml-auto w-full max-w-xs">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input className="input !pl-9" value={q} placeholder={t('invoices.search')} aria-label={t('invoices.search')}
            onChange={(e) => { setQ(e.target.value); setOffset(0); }} />
        </label>
      </div>

      <GlassCard className="!p-0 overflow-hidden">
        {loading && <div className="h-0.5 w-full overflow-hidden bg-line"><div className="bar-indeterminate h-full w-2/5 rounded-full bg-brand" /></div>}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-wide text-muted">
              <th className="px-5 py-3 font-semibold">{t('invoices.th.number')}</th>
              <th className="px-5 py-3 font-semibold">{t('invoices.th.issued')}</th>
              <th className="px-5 py-3 font-semibold">{t('invoices.th.tenant')}</th>
              <th className="px-5 py-3 font-semibold">{t('invoices.th.kind')}</th>
              <th className="px-5 py-3 text-right font-semibold">{t('invoices.th.total')}</th>
              <th className="px-5 py-3 text-right font-semibold">{t('invoices.th.outstanding')}</th>
              <th className="px-5 py-3 font-semibold">{t('invoices.th.due')}</th>
              <th className="px-5 py-3 font-semibold">{t('invoices.th.status')}</th>
              <th className="px-5 py-3"></th>
            </tr></thead>
            <tbody>
              {(data?.rows ?? []).map((r) => (
                <tr key={r.id} className="border-t border-line hover:bg-black/[0.02]">
                  <td className="px-5 py-3 font-mono text-xs font-semibold text-ink">
                    <Link href={`/invoices/${r.id}`} className="hover:underline">{r.number || t('common.none')}</Link>
                  </td>
                  <td className="px-5 py-3 text-muted">{date(r.issuedOn)}</td>
                  <td className="px-5 py-3">
                    <div className="font-medium text-ink">{r.tenantName || t('common.none')}</div>
                    <div className="text-xs text-muted">{r.unitLabel}</div>
                  </td>
                  <td className="px-5 py-3">
                    <div>{t(`invoices.kind.${r.kind === 'once_off' ? 'once_off' : 'monthly'}` as MessageKey)}</div>
                    {r.kind === 'once_off' && r.firstLine && <div className="max-w-[14rem] truncate text-xs text-muted">{r.firstLine}</div>}
                  </td>
                  <td className="px-5 py-3 text-right font-semibold tabular-nums text-ink">{money(r.total)}</td>
                  <td className="px-5 py-3 text-right tabular-nums">{money(Math.max(0, r.outstanding))}</td>
                  <td className="px-5 py-3 text-muted">{date(r.dueDate)}</td>
                  <td className="px-5 py-3"><Badge tone={tone(r.status)}>{statusLabel(r.status)}</Badge></td>
                  <td className="px-5 py-3">
                    <div className="flex justify-end gap-1">
                      <Link href={`/invoices/${r.id}`}><Button variant="ghost" aria-label={t('invoices.view')}><FileText size={14} /></Button></Link>
                      <a href={`/invoices/${r.id}?print=1`} target="_blank" rel="noopener"><Button variant="ghost" aria-label={t('invoices.printInvoice')} title={t('invoices.printInvoice')}><Printer size={14} /></Button></a>
                      <Button variant="ghost" loading={busy === r.id} disabled={!r.hasTenant || r.status === 'void'}
                        title={!r.hasTenant ? t('invoices.noTenant') : t('invoices.resend')} aria-label={t('invoices.resend')}
                        onClick={() => resend(r)}><Send size={14} /></Button>
                    </div>
                  </td>
                </tr>
              ))}
              {data && data.rows.length === 0 && <tr><td colSpan={9}><EmptyState>{t('invoices.empty')}</EmptyState></td></tr>}
            </tbody>
          </table>
        </div>
        {data && (
          <div className="px-5 pb-4">
            <Pager total={data.total} limit={data.limit} offset={offset} onChange={setOffset} noun={t('invoices.noun')} />
          </div>
        )}
      </GlassCard>
    </div>
  );
}
