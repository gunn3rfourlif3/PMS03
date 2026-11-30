'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Plus, Search, Trash2, X } from 'lucide-react';
import { api, auth } from '@/lib/api';
import { GlassCard, PageHeader, Button, Field, ConfirmModal, Badge } from '@/components/ui';
import { useLocale } from '@/components/locale-provider';

interface Line { description: string; amount: string; vat: boolean }
const VAT_RATE = 0.15; // preview only — the API computes the invoice (za-vat.tax.ts)
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Today + n days, in South Africa, as YYYY-MM-DD. */
const saDate = (plusDays = 0) => new Date(Date.now() + 2 * 3600 * 1000 + plusDays * 86400000).toISOString().slice(0, 10);

/**
 * A once-off invoice: pick the lease, add lines, issue. Issuing posts it,
 * numbers it and emails it with its PDF, and it cannot be edited afterwards —
 * so the form previews the total and asks once before it goes.
 */
export default function NewInvoicePage() {
  const router = useRouter();
  const { t, money } = useLocale();
  const [ready, setReady] = useState(false);
  const [q, setQ] = useState('');
  const [options, setOptions] = useState<any[]>([]);
  const [lease, setLease] = useState<any | null>(null);
  const [lines, setLines] = useState<Line[]>([{ description: '', amount: '', vat: false }]);
  const [dueDate, setDueDate] = useState(saDate(7));
  const [vatRegistered, setVatRegistered] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!auth.get()) { router.replace('/login'); return; }
    setReady(true);
    api.vatSettings().then((v) => setVatRegistered(!!v?.registered)).catch(() => setVatRegistered(false));
    // eslint-disable-next-line
  }, []);

  useEffect(() => {
    if (!ready || lease) return;
    const h = setTimeout(() => { api.invoiceLeaseOptions(q).then(setOptions).catch((e) => setErr(e.message)); }, q ? 250 : 0);
    return () => clearTimeout(h);
  }, [ready, q, lease]);

  if (!ready) return null;

  const parsed = lines.map((l) => ({ ...l, n: Number(String(l.amount).replace(',', '.')) }));
  const subtotal = round2(parsed.reduce((s, l) => s + (Number.isFinite(l.n) && l.n > 0 ? l.n : 0), 0));
  const vat = vatRegistered ? round2(parsed.filter((l) => l.vat && l.n > 0).reduce((s, l) => s + l.n, 0) * VAT_RATE) : 0;
  const total = round2(subtotal + vat);
  const complete = !!lease && parsed.length > 0 && parsed.every((l) => l.description.trim() && Number.isFinite(l.n) && l.n > 0) && !!dueDate;

  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const issue = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api.createInvoice({
        leaseId: lease.id, dueDate,
        lines: parsed.map((l) => ({ description: l.description.trim(), amount: l.n, vat: vatRegistered && l.vat })),
      });
      router.push(`/invoices/${r.id}?issued=${r.emailed ? 'emailed' : 'saved'}`);
    } catch (e: any) { setErr(e.message); setConfirm(false); } finally { setBusy(false); }
  };

  return (
    <div className="max-w-3xl">
      <Link href="/invoices" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft size={14} /> {t('invoices.back')}</Link>
      <PageHeader title={t('invoices.newTitle')} subtitle={t('invoices.newSubtitle')} printable={false} />
      {err && <div className="mb-4 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}

      <GlassCard className="mb-4">
        <div className="mb-3 font-heading text-base font-bold text-ink">{t('invoices.form.lease')}</div>
        {lease ? (
          <div className="flex items-start justify-between gap-3 rounded-xl border border-line px-4 py-3">
            <div>
              <div className="font-medium text-ink">{lease.tenantName || t('invoices.form.noTenantName')}</div>
              <div className="text-sm text-muted">{lease.unitLabel}{lease.propertyName && !String(lease.unitLabel).startsWith(lease.propertyName) ? ` · ${lease.propertyName}` : ''}</div>
              {!lease.canEmail && <div className="mt-1 text-xs text-danger">{t('invoices.form.cannotEmail')}</div>}
            </div>
            <Button variant="ghost" onClick={() => { setLease(null); setQ(''); }} aria-label={t('invoices.form.change')}><X size={14} /> {t('invoices.form.change')}</Button>
          </div>
        ) : (
          <>
            <label className="relative block">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input className="input !pl-9" autoFocus value={q} placeholder={t('invoices.form.leaseSearch')} aria-label={t('invoices.form.leaseSearch')} onChange={(e) => setQ(e.target.value)} />
            </label>
            <ul className="mt-2 max-h-72 overflow-y-auto">
              {options.map((o) => (
                <li key={o.id}>
                  <button type="button" onClick={() => setLease(o)} className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-black/[0.04]">
                    <span><span className="font-medium text-ink">{o.unitLabel}</span>{o.tenantName && <span className="text-muted"> · {o.tenantName}</span>}</span>
                    {o.status !== 'active' && <Badge tone="muted">{t('invoices.form.leaseEnded')}</Badge>}
                  </button>
                </li>
              ))}
              {options.length === 0 && <li className="px-3 py-2 text-sm text-muted">{t('invoices.form.noLeases')}</li>}
            </ul>
          </>
        )}
      </GlassCard>

      <GlassCard className="mb-4">
        <div className="mb-3 font-heading text-base font-bold text-ink">{t('invoices.form.lines')}</div>
        <div className="space-y-2">
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-[1fr_9rem_auto_auto] items-center gap-2">
              <input className="input" value={l.description} maxLength={200} placeholder={t('invoices.form.description')} aria-label={t('invoices.form.description')}
                onChange={(e) => setLine(i, { description: e.target.value })} />
              <input className="input text-right tabular-nums" inputMode="decimal" value={l.amount} placeholder="0.00" aria-label={t('invoices.form.amount')}
                onChange={(e) => setLine(i, { amount: e.target.value })} />
              {vatRegistered ? (
                <label className="flex items-center gap-1 text-xs text-muted" title={t('invoices.form.vatHint')}>
                  <input type="checkbox" checked={l.vat} onChange={(e) => setLine(i, { vat: e.target.checked })} /> {t('invoices.form.vat')}
                </label>
              ) : <span />}
              <button type="button" className="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-black/5 hover:text-danger disabled:opacity-30"
                disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label={t('invoices.form.removeLine')}><Trash2 size={15} /></button>
            </div>
          ))}
        </div>
        <Button variant="ghost" className="mt-3" disabled={lines.length >= 20} onClick={() => setLines([...lines, { description: '', amount: '', vat: false }])}>
          <Plus size={14} /> {t('invoices.form.addLine')}
        </Button>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <Field label={t('invoices.form.dueDate')}>
            <input type="date" className="input" value={dueDate} min={saDate(0)} onChange={(e) => setDueDate(e.target.value)} />
          </Field>
          <div className="self-end text-sm">
            {vat > 0 && <>
              <div className="flex justify-between text-muted"><span>{t('invoices.form.subtotal')}</span><span className="tabular-nums">{money(subtotal)}</span></div>
              <div className="flex justify-between text-muted"><span>{t('invoices.form.vatLine')}</span><span className="tabular-nums">{money(vat)}</span></div>
            </>}
            <div className="mt-1 flex justify-between border-t border-line pt-2 text-base font-bold text-ink"><span>{t('invoices.form.total')}</span><span className="tabular-nums">{money(total)}</span></div>
          </div>
        </div>
        <p className="mt-4 text-xs text-muted">{t('invoices.form.ownerNote')}</p>
      </GlassCard>

      <div className="flex justify-end gap-2">
        <Link href="/invoices"><Button variant="ghost">{t('common.cancel')}</Button></Link>
        <Button disabled={!complete} onClick={() => setConfirm(true)}>{t('invoices.form.issue')}</Button>
      </div>

      <ConfirmModal open={confirm} onClose={() => setConfirm(false)} onConfirm={issue} loading={busy}
        title={t('invoices.confirm.title')}
        message={lease ? t(lease.canEmail ? 'invoices.confirm.emailed' : 'invoices.confirm.notEmailed', { amount: money(total), name: lease.tenantName || lease.unitLabel }) : ''}
        confirmLabel={t('invoices.form.issue')} />
    </div>
  );
}
