'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Download, Printer, Send } from 'lucide-react';
import { api, auth, downloadAuthed, fetchAuthedText } from '@/lib/api';
import { Button, Field } from '@/components/ui';
import { useLocale } from '@/components/locale-provider';

const saToday = () => new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);
const threeMonthsBack = () => { const d = new Date(`${saToday()}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 3); d.setUTCDate(1); return d.toISOString().slice(0, 10); };

/** A tenant's account statement for one lease: view, print, download, email. */
export default function LeaseStatementPage() {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const { t } = useLocale();
  const frame = useRef<HTMLIFrameElement>(null);
  const [from, setFrom] = useState(threeMonthsBack());
  const [to, setTo] = useState(saToday());
  const [html, setHtml] = useState<string | null>(null);
  const [height, setHeight] = useState(1123);
  const [busy, setBusy] = useState<'' | 'pdf' | 'send'>('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');

  const load = () => {
    setHtml(null); setErr('');
    fetchAuthedText(`/invoices/lease-statement/${id}/html?from=${from}&to=${to}`).then(setHtml).catch((e) => setErr(e.message));
  };
  useEffect(() => { if (!auth.get()) { router.replace('/login'); return; } load(); /* eslint-disable-next-line */ }, [id]);

  const pdf = async () => {
    setBusy('pdf'); setErr('');
    try { await downloadAuthed(`/invoices/lease-statement/${id}/pdf?from=${from}&to=${to}`, `statement-${to}.pdf`); }
    catch (e: any) { setErr(e.message); } finally { setBusy(''); }
  };
  const email = async () => {
    setBusy('send'); setErr(''); setNote('');
    try { const r = await api.emailStatement(id, from, to); setNote(r.emailed ? t('statement.emailed') : t('statement.noEmail')); }
    catch (e: any) { setErr(e.message); } finally { setBusy(''); }
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <Link href="/leases" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft size={14} /> {t('statement.back')}</Link>
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t('statement.from')}><input type="date" className="input" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label={t('statement.to')}><input type="date" className="input" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
          <Button variant="ghost" onClick={load}>{t('statement.show')}</Button>
          <Button variant="ghost" disabled={!html} onClick={() => frame.current?.contentWindow?.print()}><Printer size={15} /> {t('invoices.print')}</Button>
          <Button variant="ghost" disabled={!html} loading={busy === 'pdf'} onClick={pdf}><Download size={15} /> {t('invoices.downloadPdf')}</Button>
          <Button disabled={!html} loading={busy === 'send'} onClick={email}><Send size={15} /> {t('receipts.email')}</Button>
        </div>
      </div>
      {err && <div className="mb-4 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}
      {note && <div className="mb-4 rounded-xl px-3 py-2 text-sm text-brand" style={{ background: 'color-mix(in srgb, var(--brand) 12%, transparent)' }}>{note}</div>}
      <div className="overflow-x-auto rounded-2xl bg-black/[0.04] p-4">
        {html ? (
          <iframe ref={frame} title="statement" srcDoc={html} sandbox="allow-same-origin allow-modals"
            className="mx-auto block rounded-md bg-white shadow-soft" style={{ width: 794, height, border: 0 }}
            onLoad={() => { const d = frame.current?.contentDocument; if (d) setHeight(Math.max(1123, d.documentElement.scrollHeight)); }} />
        ) : !err && <div className="py-24 text-center text-sm text-muted">{t('statement.loading')}</div>}
      </div>
    </div>
  );
}
