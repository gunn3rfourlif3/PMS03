'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { api, auth } from '@/lib/api';
import { GlassCard, PageHeader, Button, Field, ConfirmModal } from '@/components/ui';
import { useLocale } from '@/components/locale-provider';
import LeasePicker from '@/components/lease-picker';
import LineEditor, { blankLine, CatalogueItem, EditLine, LineTotals, linesComplete, previewTotals, toPayload } from '@/components/line-editor';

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
  const [items, setItems] = useState<CatalogueItem[]>([]);
  const [lines, setLines] = useState<EditLine[]>([blankLine(false)]);
  const [dueDate, setDueDate] = useState(saDate(7));
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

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
      <PageHeader title={t('invoices.newTitle')} subtitle={t('invoices.newSubtitle')} printable={false} />
      {err && <div className="mb-4 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}

      <GlassCard className="mb-4">
        <div className="mb-3 font-heading text-base font-bold text-ink">{t('invoices.form.lease')}</div>
        <LeasePicker value={lease} onChange={setLease} />
      </GlassCard>

      <GlassCard className="mb-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div className="font-heading text-base font-bold text-ink">{t('invoices.form.lines')}</div>
          <Link href="/invoices/items" className="text-sm text-muted hover:text-ink">{t('items.manage')}</Link>
        </div>
        <LineEditor lines={lines} onChange={setLines} items={items} vatRegistered={vatRegistered} />
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <Field label={t('invoices.form.dueDate')}>
            <input type="date" className="input" value={dueDate} min={saDate(0)} onChange={(e) => setDueDate(e.target.value)} />
          </Field>
          <div className="self-end"><LineTotals lines={lines} vatRegistered={vatRegistered} /></div>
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
