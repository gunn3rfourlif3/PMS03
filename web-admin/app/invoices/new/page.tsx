'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { api, auth } from '@/lib/api';
import { GlassCard, PageHeader, Button, Field, ConfirmModal } from '@/components/ui';
import { useLocale } from '@/components/locale-provider';
import LeasePicker from '@/components/lease-picker';
import BillToModal from '@/components/bill-to-modal';
import UtilityReadings from '@/components/utility-readings';
import LineEditor, { blankLine, CatalogueItem, EditLine, LineTotals, lineProblems, linesComplete, previewTotals, toPayload } from '@/components/line-editor';

/** Today + n days, in South Africa, as YYYY-MM-DD. */
const saDate = (plusDays = 0) => new Date(Date.now() + 2 * 3600 * 1000 + plusDays * 86400000).toISOString().slice(0, 10);

/**
 * A once-off invoice: pick the lease, add lines (item, quantity, rate, VAT),
 * issue. Issuing posts it, numbers it and emails it with its PDF, and it cannot
 * be edited afterwards — so the form previews the total and asks once.
 */
export default function NewInvoicePage() {
  const router = useRouter();
  const { t, money } = useLocale();
  const [ready, setReady] = useState(false);
  const [lease, setLease] = useState<any | null>(null);
  const [vatRegistered, setVatRegistered] = useState(false);
  const [billFor, setBillFor] = useState<string | null>(null);
  const [items, setItems] = useState<CatalogueItem[]>([]);
  const [lines, setLines] = useState<EditLine[]>([blankLine(false)]);
  const [dueDate, setDueDate] = useState(saDate(7));
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!auth.get()) { router.replace('/login'); return; }
    setReady(true);
    api.vatSettings().then((v) => {
      const reg = !!v?.registered;
      setVatRegistered(reg);
      setLines((ls) => ls.map((l) => (l.description || l.rate ? l : blankLine(reg))));
    }).catch(() => setVatRegistered(false));
    api.invoiceItems().then(setItems).catch(() => setItems([]));
    // eslint-disable-next-line
  }, []);

  if (!ready) return null;
  const { total } = previewTotals(lines, vatRegistered);
  const complete = !!lease && linesComplete(lines) && !!dueDate;
  // Why it would not issue, said next to the button (it used to sit greyed
  // out with no reason given, which read as "saving does nothing").
  const problems = [
    ...(!lease ? [t('lines.problem.lease')] : []),
    ...lineProblems(lines, t),
    ...(!dueDate ? [t('lines.problem.dueDate')] : []),
  ];

  const issue = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api.createInvoice({ leaseId: lease.id, dueDate, lines: toPayload(lines, vatRegistered) });
      router.push(`/invoices/${r.id}?issued=${r.emailed ? 'emailed' : 'saved'}`);
    } catch (e: any) { setErr(e.message); setConfirm(false); } finally { setBusy(false); }
  };

  return (
    <div className="max-w-5xl">
      <Link href="/invoices" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft size={14} /> {t('invoices.back')}</Link>
      <PageHeader title={t('invoices.newTitle')} subtitle={t('invoices.newSubtitle')} printable={false} back={false} />
      {err && <div className="mb-4 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}

      <GlassCard className="mb-4">
        <div className="mb-3 font-heading text-base font-bold text-ink"><span className="mr-2 text-brand">1</span>{t('invoices.form.lease')}</div>
        <LeasePicker value={lease} onChange={setLease} />
      </GlassCard>

      {(
        <GlassCard className="mb-4">
          <div className="mb-1 font-heading text-base font-bold text-ink"><span className="mr-2 text-brand">2</span>{t('readings.title')} <span className="text-sm font-normal text-muted">{t('readings.optional')}</span></div>
          <p className="mb-3 text-xs text-muted">{t('readings.blurbInvoice')}</p>
          {!lease ? <p className="text-sm text-muted">{t('readings.chooseLease')}</p> : <UtilityReadings leaseId={lease.id} lines={lines} vatRegistered={vatRegistered}
            onAdd={(l) => setLines([...lines.filter((x) => x.description.trim() || x.rate.trim()), l])} />}
        </GlassCard>
      )}

      <GlassCard className="mb-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div className="font-heading text-base font-bold text-ink"><span className="mr-2 text-brand">3</span>{t('invoices.form.lines')}</div>
          <Link href="/invoices/items" className="text-sm text-muted hover:text-ink">{t('items.manage')}</Link>
        </div>
        <LineEditor lines={lines} onChange={setLines} items={items} vatRegistered={vatRegistered} />
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <Field label={t('invoices.form.dueDate')}>
            <input type="date" className="input" value={dueDate} min={saDate(0)} onChange={(e) => setDueDate(e.target.value)} />
          </Field>
          <div className="self-end"><LineTotals lines={lines} vatRegistered={vatRegistered} /></div>
        </div>
        {/* SARS: a tax invoice over R5,000 must carry the recipient's address
            (and VAT number, if registered). Warned, not blocked. */}
        {lease && !lease.hasBillAddress && vatRegistered && total > 5000 && lines.some((l) => l.vatType === 'standard') && (
          <div className="mt-4 rounded-xl border px-4 py-3 text-sm" style={{ borderColor: '#E6C9B8', background: '#FCF1EA', color: '#7A3B12' }}>
            {t('billTo.warnInvoice')}{' '}
            <button type="button" className="font-semibold underline" onClick={() => setBillFor(lease.id)}>{t('billTo.add')}</button>
          </div>
        )}
        <p className="mt-4 text-xs text-muted">{t('invoices.form.ownerNote')}</p>
      </GlassCard>
      <BillToModal leaseId={billFor} onClose={() => setBillFor(null)} onSaved={() => setLease((l: any) => (l ? { ...l, hasBillAddress: true } : l))} />

      <div className="flex justify-end gap-2">
        <Link href="/invoices"><Button variant="ghost">{t('common.cancel')}</Button></Link>
        <Button onClick={() => { setTried(true); setErr(''); if (complete) setConfirm(true); }}>{t('invoices.form.issue')}</Button>
      </div>
      {tried && problems.length > 0 && (
        <ul className="mt-3 list-disc rounded-xl bg-dangerbg py-2 pl-8 pr-3 text-sm text-danger">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
      )}
      {err && <div className="mt-3 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger" role="alert">{err}</div>}

      <ConfirmModal open={confirm} onClose={() => setConfirm(false)} onConfirm={issue} loading={busy}
        title={t('invoices.confirm.title')}
        message={lease ? t(lease.canEmail ? 'invoices.confirm.emailed' : 'invoices.confirm.notEmailed', { amount: money(total), name: lease.tenantName || lease.unitLabel }) : ''}
        confirmLabel={t('invoices.form.issue')} />
    </div>
  );
}
