'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Plus, Search } from 'lucide-react';
import { api, auth } from '@/lib/api';
import { GlassCard, PageHeader, Button, Badge, EmptyState, Segmented } from '@/components/ui';
import { useLocale } from '@/components/locale-provider';
import Pager from '@/components/pager';
import type { MessageKey } from '@shared/i18n';

type Status = '' | 'draft' | 'sent' | 'accepted' | 'declined' | 'expired' | 'invoiced';
const quoteStatus = (q: any): string => (q.expired ? 'expired' : q.status);
const quoteTone = (s: string): 'success' | 'brand' | 'muted' | 'danger' =>
  s === 'accepted' || s === 'invoiced' ? 'success' : s === 'declined' || s === 'expired' ? 'danger' : s === 'draft' ? 'muted' : 'brand';

/** Quotes, newest first: draft → sent → accepted / declined → invoiced. */
export default function QuotesPage() {
  const router = useRouter();
  const { t, money, date } = useLocale();
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState<Status>('');
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<{ rows: any[]; total: number; limit: number } | null>(null);
  const [err, setErr] = useState('');
  const seq = useRef(0);

  const load = useCallback(async (o: { status: Status; q: string; offset: number }) => {
    const mine = ++seq.current;
    try { const r = await api.quotes({ ...o, limit: 50 }); if (mine === seq.current) setData(r); }
    catch (e: any) { if (mine === seq.current) setErr(e.message); }
  }, []);
  useEffect(() => { if (!auth.get()) { router.replace('/login'); return; } setReady(true); /* eslint-disable-next-line */ }, []);
  useEffect(() => {
    if (!ready) return;
    const h = setTimeout(() => load({ status, q, offset }), q ? 300 : 0);
    return () => clearTimeout(h);
  }, [ready, status, q, offset, load]);

  if (!ready) return null;
  return (
    <div>
      <PageHeader title={t('quotes.title')} subtitle={t('quotes.subtitle')}
        action={<><Link href="/invoices/items"><Button variant="ghost">{t('items.manage')}</Button></Link><Link href="/quotes/new"><Button><Plus size={16} /> {t('quotes.new')}</Button></Link></>} />
      {err && <div className="mb-4 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented<Status> label={t('quotes.th.status')} value={status} onChange={(v) => { setStatus(v); setOffset(0); }}
          options={(['', 'draft', 'sent', 'accepted', 'declined', 'expired', 'invoiced'] as Status[]).map((s) => ({ value: s, label: s ? t(`quotes.status.${s}` as MessageKey) : t('invoices.filter.all') }))} />
        <label className="relative ml-auto w-full max-w-xs">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input className="input !pl-9" value={q} placeholder={t('invoices.search')} aria-label={t('invoices.search')} onChange={(e) => { setQ(e.target.value); setOffset(0); }} />
        </label>
      </div>
      <GlassCard className="!p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-wide text-muted">
              <th className="px-5 py-3 font-semibold">{t('quotes.th.number')}</th>
              <th className="px-5 py-3 font-semibold">{t('quotes.th.date')}</th>
              <th className="px-5 py-3 font-semibold">{t('invoices.th.tenant')}</th>
              <th className="px-5 py-3 text-right font-semibold">{t('invoices.th.total')}</th>
              <th className="px-5 py-3 font-semibold">{t('quotes.th.validUntil')}</th>
              <th className="px-5 py-3 font-semibold">{t('quotes.th.status')}</th>
              <th className="px-5 py-3 font-semibold">{t('quotes.th.invoice')}</th>
            </tr></thead>
            <tbody>
              {(data?.rows ?? []).map((r) => {
                const s = quoteStatus(r);
                return (
                  <tr key={r.id} className="border-t border-line hover:bg-black/[0.02]">
                    <td className="px-5 py-3 font-mono text-xs font-semibold text-ink"><Link href={`/quotes/${r.id}`} className="hover:underline">{r.number}</Link></td>
                    <td className="px-5 py-3 text-muted">{date(r.issueDate)}</td>
                    <td className="px-5 py-3"><div className="font-medium text-ink">{r.tenantName || t('common.none')}</div><div className="text-xs text-muted">{r.unitLabel}</div></td>
                    <td className="px-5 py-3 text-right font-semibold tabular-nums text-ink">{money(r.total)}</td>
                    <td className="px-5 py-3 text-muted">{date(r.validUntil)}</td>
                    <td className="px-5 py-3"><Badge tone={quoteTone(s)}>{t(`quotes.status.${s}` as MessageKey)}</Badge></td>
                    <td className="px-5 py-3 font-mono text-xs">{r.invoiceId ? <Link href={`/invoices/${r.invoiceId}`} className="hover:underline">{r.invoiceNumber}</Link> : t('common.none')}</td>
                  </tr>
                );
              })}
              {data && data.rows.length === 0 && <tr><td colSpan={7}><EmptyState>{t('quotes.empty')}</EmptyState></td></tr>}
            </tbody>
          </table>
        </div>
        {data && <div className="px-5 pb-4"><Pager total={data.total} limit={data.limit} offset={offset} onChange={setOffset} noun={t('quotes.noun')} /></div>}
      </GlassCard>
    </div>
  );
}
