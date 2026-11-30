'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Download, Printer, Send } from 'lucide-react';
import { api, auth, downloadAuthed, fetchAuthedText } from '@/lib/api';
import { Button } from '@/components/ui';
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
  const { t } = useLocale();
  const frame = useRef<HTMLIFrameElement>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [height, setHeight] = useState(1123);
  const [busy, setBusy] = useState<'' | 'pdf' | 'send'>('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState(
    issued === 'emailed' ? t('invoices.issuedEmailed') : issued === 'saved' ? t('invoices.issuedNotEmailed') : '',
  );

  useEffect(() => {
    if (!auth.get()) { router.replace('/login'); return; }
    fetchAuthedText(`/invoices/${id}/html`).then(setHtml).catch((e) => setErr(e.message));
    // eslint-disable-next-line
  }, [id]);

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
          <Button variant="ghost" disabled={!html} onClick={() => frame.current?.contentWindow?.print()}><Printer size={15} /> {t('invoices.print')}</Button>
          <Button variant="ghost" disabled={!html} loading={busy === 'pdf'} onClick={pdf}><Download size={15} /> {t('invoices.downloadPdf')}</Button>
          <Button disabled={!html} loading={busy === 'send'} onClick={resend}><Send size={15} /> {t('invoices.resend')}</Button>
        </div>
      </div>
      {err && <div className="mb-4 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}
      {note && <div className="mb-4 rounded-xl px-3 py-2 text-sm text-brand" style={{ background: 'color-mix(in srgb, var(--brand) 12%, transparent)' }}>{note}</div>}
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
