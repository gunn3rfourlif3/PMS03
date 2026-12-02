'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Download, Printer, Send, FileMinus } from 'lucide-react';
import { api, auth, downloadAuthed, fetchAuthedText } from '@/lib/api';
import { Button, Field, Modal } from '@/components/ui';
import { useLocale } from '@/components/locale-provider';

/**
 * One invoice as the tenant receives it: the same document the API renders to
 * PDF, shown in a frame so its own styles cannot leak into the back office.
 */
export default function InvoiceViewPage() {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const issued = params.get('issued');
  // Opened from the list's Print button: print as soon as the document is in.
  const autoPrint = useRef(params.get('print') === '1');
  const { t, money } = useLocale();
  const frame = useRef<HTMLIFrameElement>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [height, setHeight] = useState(1123);
  const [busy, setBusy] = useState<'' | 'pdf' | 'send'>('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState(
    issued === 'emailed' ? t('invoices.issuedEmailed') : issued === 'saved' ? t('invoices.issuedNotEmailed') : '',
  );

  const [credits, setCredits] = useState<any[]>([]);
  const [creditOpen, setCreditOpen] = useState(false);
  const [cAmount, setCAmount] = useState('');
  const [cReason, setCReason] = useState('');
  const [cEmail, setCEmail] = useState(true);
  const [cBusy, setCBusy] = useState(false);
  const [cErr, setCErr] = useState('');
  const loadDoc = () => fetchAuthedText(`/invoices/${id}/html`).then(setHtml).catch((e) => setErr(e.message));
  const loadCredits = () => api.invoiceCreditNotes(id).then(setCredits).catch(() => setCredits([]));

  useEffect(() => {
    if (!auth.get()) { router.replace('/login'); return; }
    void loadDoc(); void loadCredits();
    // eslint-disable-next-line
  }, [id]);

  // The first print is the original; if it already left once, fetch the
  // "Copy" version before printing.
  const print = async () => {
    try {
      const r = await api.markInvoiceDelivered(id);
      if (!r.original) {
        const copy = await fetchAuthedText(`/invoices/${id}/html`);
        autoPrint.current = true;
        setHtml(copy);
        return;
      }
    } catch { /* print what is on screen */ }
    frame.current?.contentWindow?.print();
  };

  const issueCredit = async () => {
    setCBusy(true); setCErr('');
    try {
      const r = await api.createCreditNote(id, { amount: Number(cAmount), reason: cReason, email: cEmail });
      setCreditOpen(false); setCAmount(''); setCReason('');
      setNote(t('credit.issued', { number: r.number }) + (r.emailed ? ` ${t('credit.emailed')}` : ''));
      await Promise.all([loadDoc(), loadCredits()]);
    } catch (e: any) { setCErr(e.message); } finally { setCBusy(false); }
  };

  const number = html ? (/Invoice no\.<\/dt><dd>([^<]*)</.exec(html)?.[1] ?? 'invoice') : 'invoice';

  const pdf = async () => {
    setBusy('pdf'); setErr('');
    try { await downloadAuthed(`/invoices/${id}/pdf`, `${number}.pdf`); }
    catch (e: any) { setErr(e.message); } finally { setBusy(''); }
  };
  const resend = async () => {
    setBusy('send'); setErr(''); setNote('');
    try {
      const r = await api.resendInvoice(id);
      setNote(r.queued ? t('invoices.resent', { number }) : t('invoices.noTenant'));
    } catch (e: any) { setErr(e.message); } finally { setBusy(''); }
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Link href="/invoices" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft size={14} /> {t('invoices.back')}</Link>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" disabled={!html} onClick={() => void print()}><Printer size={15} /> {t('invoices.print')}</Button>
          <Button variant="ghost" disabled={!html} onClick={() => { setCErr(''); setCreditOpen(true); }}><FileMinus size={15} /> {t('credit.new')}</Button>
          <Button variant="ghost" disabled={!html} loading={busy === 'pdf'} onClick={pdf}><Download size={15} /> {t('invoices.downloadPdf')}</Button>
          <Button disabled={!html} loading={busy === 'send'} onClick={resend}><Send size={15} /> {t('invoices.resend')}</Button>
        </div>
      </div>
      {err && <div className="mb-4 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}
      {note && <div className="mb-4 rounded-xl px-3 py-2 text-sm text-brand" style={{ background: 'color-mix(in srgb, var(--brand) 12%, transparent)' }}>{note}</div>}
      {credits.length > 0 && (
        <div className="mb-4 rounded-xl border border-line px-4 py-3 text-sm">
          <div className="mb-1 font-semibold text-ink">{t('credit.list')}</div>
          {credits.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
              <span><a className="font-mono text-xs font-semibold text-ink hover:underline" href={`/credit-notes/${c.id}`} target="_blank" rel="noreferrer">{c.number}</a> · {c.reason}</span>
              <span className="tabular-nums font-semibold text-ink">{money(-c.total)}</span>
            </div>
          ))}
        </div>
      )}
      <Modal open={creditOpen} onClose={() => setCreditOpen(false)} title={t('credit.new')}
        footer={<div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setCreditOpen(false)}>{t('common.cancel')}</Button>
          <Button onClick={() => void issueCredit()} loading={cBusy} disabled={cBusy || !(Number(cAmount) > 0) || cReason.trim().length < 3}>{t('credit.issue')}</Button>
        </div>}>
        {cErr && <div className="mb-3 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{cErr}</div>}
        <div className="flex flex-col gap-3">
          <p className="text-xs text-muted">{t('credit.blurb')}</p>
          <Field label={t('credit.amount')}><input className="input" inputMode="decimal" value={cAmount} onChange={(e) => setCAmount(e.target.value)} /></Field>
          <Field label={t('credit.reason')}><input className="input" value={cReason} maxLength={300} onChange={(e) => setCReason(e.target.value)} placeholder={t('credit.reasonHint')} /></Field>
          <label className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" checked={cEmail} onChange={(e) => setCEmail(e.target.checked)} /> {t('receipts.emailToTenant')}</label>
        </div>
      </Modal>
      <div className="overflow-x-auto rounded-2xl bg-black/[0.04] p-4">
        {html ? (
          <iframe ref={frame} title={number} srcDoc={html} sandbox="allow-same-origin allow-modals"
            className="mx-auto block rounded-md bg-white shadow-soft" style={{ width: 794, height, border: 0 }}
            onLoad={() => {
              const d = frame.current?.contentDocument;
              if (d) setHeight(Math.max(1123, d.documentElement.scrollHeight));
              if (autoPrint.current) {
                autoPrint.current = false;
                // Fonts are embedded; give them a beat to be applied before printing.
                (d as any)?.fonts?.ready?.then(() => frame.current?.contentWindow?.print()) ?? frame.current?.contentWindow?.print();
              }
            }} />
        ) : !err && <div className="py-24 text-center text-sm text-muted">{t('invoices.loading')}</div>}
      </div>
    </div>
  );
}
