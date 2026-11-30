'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Check, Download, FileOutput, Pencil, Printer, Send, Trash2, X } from 'lucide-react';
import { api, auth, downloadAuthed, fetchAuthedText } from '@/lib/api';
import { Badge, Button, ConfirmModal, Field, Modal } from '@/components/ui';
import { useLocale } from '@/components/locale-provider';
import type { MessageKey } from '@shared/i18n';

const saDate = (plusDays = 0) => new Date(Date.now() + 2 * 3600 * 1000 + plusDays * 86400000).toISOString().slice(0, 10);

/**
 * One quote: the document as the tenant receives it, and what can be done
 * with it next — edit (draft only), send, record the tenant's answer, or
 * turn it into an invoice.
 */
export default function QuoteViewPage() {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const { t, money } = useLocale();
  const frame = useRef<HTMLIFrameElement>(null);
  const [q, setQ] = useState<any>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [height, setHeight] = useState(1123);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState<'' | 'delete' | 'decline'>('');
  const [convert, setConvert] = useState(false);
  const [dueDate, setDueDate] = useState(saDate(7));

  const load = async () => {
    try {
      const [row, doc] = await Promise.all([api.quote(id), fetchAuthedText(`/quotes/${id}/html`)]);
      setQ(row); setHtml(doc);
    } catch (e: any) { setErr(e.message); }
  };
  useEffect(() => { if (!auth.get()) { router.replace('/login'); return; } load(); /* eslint-disable-next-line */ }, [id]);

  const run = async (key: string, fn: () => Promise<any>, ok?: (r: any) => string) => {
    setBusy(key); setErr(''); setNote('');
    try { const r = await fn(); if (ok) setNote(ok(r)); await load(); return r; }
    catch (e: any) { setErr(e.message); } finally { setBusy(''); }
  };

  const status = q ? (q.expired ? 'expired' : q.status) : '';
  const open = q && ['draft', 'sent'].includes(q.status);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/quotes" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft size={14} /> {t('quotes.back')}</Link>
          {q && <span className="font-mono text-sm font-semibold text-ink">{q.number}</span>}
          {q && <Badge tone={status === 'accepted' || status === 'invoiced' ? 'success' : status === 'declined' || status === 'expired' ? 'danger' : status === 'draft' ? 'muted' : 'brand'}>{t(`quotes.status.${status}` as MessageKey)}</Badge>}
          {q?.invoiceId && <Link href={`/invoices/${q.invoiceId}`} className="text-sm text-brand hover:underline">{t('quotes.invoicedAs', { number: q.invoiceNumber })}</Link>}
        </div>
        <div className="flex flex-wrap gap-2">
          {q?.status === 'draft' && <Link href={`/quotes/new?id=${id}`}><Button variant="ghost"><Pencil size={15} /> {t('quotes.edit')}</Button></Link>}
          {q?.status === 'draft' && <Button variant="ghost" onClick={() => setConfirm('delete')}><Trash2 size={15} /> {t('quotes.delete')}</Button>}
          {open && <Button variant="ghost" loading={busy === 'send'} onClick={() => run('send', () => api.sendQuote(id), (r) => (r.emailed ? t('quotes.sentEmailed') : t('quotes.sentNotEmailed')))}><Send size={15} /> {q.status === 'sent' ? t('quotes.resend') : t('quotes.send')}</Button>}
          {open && <Button variant="ghost" loading={busy === 'accept'} onClick={() => run('accept', () => api.acceptQuote(id))}><Check size={15} /> {t('quotes.markAccepted')}</Button>}
          {open && <Button variant="ghost" onClick={() => setConfirm('decline')}><X size={15} /> {t('quotes.markDeclined')}</Button>}
          {q?.status === 'declined' && <Button variant="ghost" loading={busy === 'accept'} onClick={() => run('accept', () => api.acceptQuote(id))}><Check size={15} /> {t('quotes.markAccepted')}</Button>}
          <Button variant="ghost" disabled={!html} onClick={() => frame.current?.contentWindow?.print()}><Printer size={15} /> {t('invoices.print')}</Button>
          <Button variant="ghost" disabled={!q} loading={busy === 'pdf'} onClick={() => run('pdf', () => downloadAuthed(`/quotes/${id}/pdf`, `${q.number}.pdf`))}><Download size={15} /> {t('invoices.downloadPdf')}</Button>
          {q && ['draft', 'sent', 'accepted'].includes(q.status) && <Button onClick={() => setConvert(true)}><FileOutput size={15} /> {t('quotes.convert')}</Button>}
        </div>
      </div>
      {err && <div className="mb-4 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}
      {note && <div className="mb-4 rounded-xl px-3 py-2 text-sm text-brand" style={{ background: 'color-mix(in srgb, var(--brand) 12%, transparent)' }}>{note}</div>}
      <div className="overflow-x-auto rounded-2xl bg-black/[0.04] p-4">
        {html ? (
          <iframe ref={frame} title={q?.number ?? 'quote'} srcDoc={html} sandbox="allow-same-origin allow-modals"
            className="mx-auto block rounded-md bg-white shadow-soft" style={{ width: 794, height, border: 0 }}
            onLoad={() => { const d = frame.current?.contentDocument; if (d) setHeight(Math.max(1123, d.documentElement.scrollHeight)); }} />
        ) : !err && <div className="py-24 text-center text-sm text-muted">{t('invoices.loading')}</div>}
      </div>

      <ConfirmModal open={confirm === 'delete'} onClose={() => setConfirm('')} tone="danger" loading={busy === 'delete'}
        title={t('quotes.deleteTitle')} message={t('quotes.deleteBody')} confirmLabel={t('quotes.delete')}
        onConfirm={async () => { await run('delete', () => api.deleteQuote(id)); router.push('/quotes'); }} />
      <ConfirmModal open={confirm === 'decline'} onClose={() => setConfirm('')} loading={busy === 'decline'}
        title={t('quotes.declineTitle')} message={t('quotes.declineBody')} confirmLabel={t('quotes.markDeclined')}
        onConfirm={async () => { await run('decline', () => api.declineQuote(id)); setConfirm(''); }} />
      <Modal open={convert} onClose={() => setConvert(false)} title={t('quotes.convertTitle')} size="sm"
        footer={<>
          <Button variant="ghost" onClick={() => setConvert(false)}>{t('common.cancel')}</Button>
          <Button loading={busy === 'convert'} onClick={async () => {
            const r = await run('convert', () => api.convertQuote(id, dueDate));
            setConvert(false);
            if (r?.invoiceId) router.push(`/invoices/${r.invoiceId}?issued=${r.emailed ? 'emailed' : 'saved'}`);
          }}>{t('quotes.convert')}</Button>
        </>}>
        <p className="mb-3 text-sm text-muted">{q ? t('quotes.convertBody', { amount: money(q.total) }) : ''}</p>
        <Field label={t('invoices.form.dueDate')}>
          <input type="date" className="input" value={dueDate} min={saDate(0)} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
      </Modal>
    </div>
  );
}
