'use client';
import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Save } from 'lucide-react';
import { api, auth } from '@/lib/api';
import { GlassCard, PageHeader, Button, Field } from '@/components/ui';
import { useLocale } from '@/components/locale-provider';
import LeasePicker from '@/components/lease-picker';
import LineEditor, { blankLine, CatalogueItem, EditLine, fromStored, LineTotals, linesComplete, toPayload } from '@/components/line-editor';

const saDate = (plusDays = 0) => new Date(Date.now() + 2 * 3600 * 1000 + plusDays * 86400000).toISOString().slice(0, 10);

/** New quote, or edit a draft (?id=…). Saving keeps it a draft; sending is on the quote's page. */
function QuoteForm() {
  const router = useRouter();
  const editId = useSearchParams().get('id');
  const { t } = useLocale();
  const [ready, setReady] = useState(false);
  const [lease, setLease] = useState<any | null>(null);
  const [vatRegistered, setVatRegistered] = useState(false);
  const [items, setItems] = useState<CatalogueItem[]>([]);
  const [lines, setLines] = useState<EditLine[]>([blankLine(false)]);
  const [validUntil, setValidUntil] = useState(saDate(30));
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!auth.get()) { router.replace('/login'); return; }
    (async () => {
      let reg = false;
      try { reg = !!(await api.vatSettings())?.registered; } catch { /* not registered */ }
      setVatRegistered(reg);
      api.invoiceItems().then(setItems).catch(() => setItems([]));
      if (editId) {
        try {
          const q = await api.quote(editId);
          setLease({ id: q.leaseId, tenantName: q.tenantName, unitLabel: q.unitLabel, propertyName: q.propertyName, canEmail: q.canEmail });
          setLines(fromStored(typeof q.lines === 'string' ? JSON.parse(q.lines) : q.lines));
          setValidUntil(q.validUntil); setNotes(q.notes ?? '');
        } catch (e: any) { setErr(e.message); }
      } else setLines([blankLine(reg)]);
      setReady(true);
    })();
    // eslint-disable-next-line
  }, [editId]);

  if (!ready) return null;
  const complete = !!lease && linesComplete(lines) && !!validUntil;

  const save = async () => {
    setBusy(true); setErr('');
    const body = { leaseId: lease.id, validUntil, notes, lines: toPayload(lines, vatRegistered) };
    try {
      const r = editId ? await api.updateQuote(editId, body) : await api.createQuote(body);
      router.push(`/quotes/${r.id}`);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="max-w-5xl">
      <Link href={editId ? `/quotes/${editId}` : '/quotes'} className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft size={14} /> {t('quotes.back')}</Link>
      <PageHeader title={editId ? t('quotes.editTitle') : t('quotes.newTitle')} subtitle={t('quotes.newSubtitle')} printable={false} />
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
          <div className="space-y-3">
            <Field label={t('quotes.validUntil')}>
              <input type="date" className="input" value={validUntil} min={saDate(0)} onChange={(e) => setValidUntil(e.target.value)} />
            </Field>
            <Field label={t('quotes.notes')}>
              <textarea className="input min-h-[90px]" maxLength={2000} value={notes} placeholder={t('quotes.notesHint')} onChange={(e) => setNotes(e.target.value)} />
            </Field>
          </div>
          <div className="self-end"><LineTotals lines={lines} vatRegistered={vatRegistered} /></div>
        </div>
      </GlassCard>
      <div className="flex justify-end gap-2">
        <Link href="/quotes"><Button variant="ghost">{t('common.cancel')}</Button></Link>
        <Button disabled={!complete} loading={busy} onClick={save}><Save size={15} /> {t('quotes.saveDraft')}</Button>
      </div>
    </div>
  );
}

export default function NewQuotePage() {
  return <Suspense fallback={null}><QuoteForm /></Suspense>;
}
