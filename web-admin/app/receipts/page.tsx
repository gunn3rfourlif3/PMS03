'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Plus, Search } from 'lucide-react';
import { api, auth } from '@/lib/api';
import { GlassCard, PageHeader, Button, Badge, EmptyState } from '@/components/ui';
import { useLocale } from '@/components/locale-provider';
import Pager from '@/components/pager';
import type { MessageKey } from '@shared/i18n';

/**
 * Receipts, newest first, with the payments still waiting for one on top so a
 * receipt can be made after the fact. "New receipt" is the by-hand route.
 */
export default function ReceiptsPage() {
  const router = useRouter();
  const { t, money, date } = useLocale();
  const [ready, setReady] = useState(false);
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<{ rows: any[]; total: number; limit: number } | null>(null);
  const [pending, setPending] = useState<any[]>([]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const seq = useRef(0);

  const load = useCallback(async (o: { q: string; offset: number }) => {
    const mine = ++seq.current;
    try { const r = await api.receipts({ ...o, limit: 50 }); if (mine === seq.current) setData(r); }
    catch (e: any) { if (mine === seq.current) setErr(e.message); }
  }, []);
  const loadPending = useCallback(() => api.unreceiptedPayments().then(setPending).catch((e: any) => setErr(e.message)), []);

  useEffect(() => { if (!auth.get()) { router.replace('/login'); return; } setReady(true); /* eslint-disable-next-line */ }, []);
  useEffect(() => { if (ready) void loadPending(); }, [ready, loadPending]);
  useEffect(() => {
    if (!ready) return;
    const h = setTimeout(() => load({ q, offset }), q ? 300 : 0);
    return () => clearTimeout(h);
  }, [ready, q, offset, load]);

  const generate = async (paymentId: string) => {
    setBusy(paymentId); setErr('');
    try { const r = await api.receiptFromPayment(paymentId); router.push(`/receipts/${r.id}`); }
    catch (e: any) { setErr(e.message); setBusy(''); }
  };

  if (!ready) return null;
  return (
    <div>
      <PageHeader title={t('receipts.title')} subtitle={t('receipts.subtitle')}
        action={<Link href="/receipts/new"><Button><Plus size={16} /> {t('receipts.new')}</Button></Link>} />
      {err && <div className="mb-4 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}

      {pending.length > 0 && (
        <GlassCard className="mb-5 !p-0 overflow-hidden">
          <div className="px-5 pt-4 pb-2">
            <h2 className="font-heading text-[16px] text-ink">{t('receipts.pending.title')}</h2>
            <p className="text-xs text-muted">{t('receipts.pending.hint')}</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs uppercase tracking-wide text-muted">
                <th className="px-5 py-3 font-semibold">{t('receipts.th.received')}</th>
                <th className="px-5 py-3 font-semibold">{t('invoices.th.tenant')}</th>
                <th className="px-5 py-3 font-semibold">{t('receipts.th.method')}</th>
                <th className="px-5 py-3 text-right font-semibold">{t('receipts.th.amount')}</th>
                <th className="px-5 py-3" />
              </tr></thead>
              <tbody>
                {pending.map((p) => (
                  <tr key={p.id} className="border-t border-line">
                    <td className="px-5 py-3 text-muted">{date(p.receivedOn)}</td>
                    <td className="px-5 py-3"><div className="font-medium text-ink">{p.tenantName || t('common.none')}</div><div className="text-xs text-muted">{p.unitLabel}</div></td>
                    <td className="px-5 py-3 text-muted">{t(`receipts.method.${p.method}` as MessageKey)}</td>
                    <td className="px-5 py-3 text-right font-semibold tabular-nums text-ink">{money(p.amount)}</td>
                    <td className="px-5 py-3 text-right">
                      <Button variant="ghost" className="dash-pay" loading={busy === p.id} disabled={!!busy} onClick={() => void generate(p.id)}>{t('receipts.generateShort')}</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </GlassCard>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <label className="relative ml-auto w-full max-w-xs">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input className="input !pl-9" value={q} placeholder={t('receipts.search')} aria-label={t('receipts.search')} onChange={(e) => { setQ(e.target.value); setOffset(0); }} />
        </label>
      </div>
      <GlassCard className="!p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-wide text-muted">
              <th className="px-5 py-3 font-semibold">{t('receipts.th.number')}</th>
              <th className="px-5 py-3 font-semibold">{t('receipts.th.received')}</th>
              <th className="px-5 py-3 font-semibold">{t('receipts.th.from')}</th>
              <th className="px-5 py-3 font-semibold">{t('receipts.th.method')}</th>
              <th className="px-5 py-3 text-right font-semibold">{t('receipts.th.amount')}</th>
              <th className="px-5 py-3 font-semibold">{t('receipts.th.source')}</th>
            </tr></thead>
            <tbody>
              {(data?.rows ?? []).map((r) => (
                <tr key={r.id} className="border-t border-line hover:bg-black/[0.02]">
                  <td className="px-5 py-3 font-mono text-xs font-semibold text-ink"><Link href={`/receipts/${r.id}`} className="hover:underline">{r.number}</Link></td>
                  <td className="px-5 py-3 text-muted">{date(r.receivedOn)}</td>
                  <td className="px-5 py-3"><div className="font-medium text-ink">{r.receivedFrom}</div><div className="text-xs text-muted">{r.unitLabel}</div></td>
                  <td className="px-5 py-3 text-muted">{t(`receipts.method.${r.method}` as MessageKey)}</td>
                  <td className="px-5 py-3 text-right font-semibold tabular-nums text-ink">{money(r.amount)}</td>
                  <td className="px-5 py-3"><Badge tone={r.paymentId ? 'success' : 'muted'}>{r.paymentId ? t('receipts.source.payment') : t('receipts.source.manual')}</Badge></td>
                </tr>
              ))}
              {data && data.rows.length === 0 && <tr><td colSpan={6}><EmptyState>{t('receipts.empty')}</EmptyState></td></tr>}
            </tbody>
          </table>
        </div>
        {data && <div className="px-5 pb-4"><Pager total={data.total} limit={data.limit} offset={offset} onChange={setOffset} noun={t('receipts.noun')} /></div>}
      </GlassCard>
    </div>
  );
}
