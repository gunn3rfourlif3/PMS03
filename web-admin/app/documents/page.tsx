'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Upload, Download, PenLine } from 'lucide-react';
import { api, auth } from '@/lib/api';
import { GlassCard, PageHeader, Button, Field, Badge, EmptyState, Modal } from '@/components/ui';
import { useLocale } from '@/components/locale-provider';
import { useDeployment } from '@/components/deployment-provider';
import type { MessageKey } from '@shared/i18n';

/**
 * Document types offered in the picker. The value is the code stored on the
 * document; the label is translated. A type outside this list (uploaded by an
 * import, or an older free-text entry) still shows, as its code.
 */
const DOC_TYPES = ['lease_agreement', 'signed_lease', 'id', 'inspection_report', 'proof_of_payment', 'other'] as const;

export default function DocumentsPage() {
  const router = useRouter();
  const { t } = useLocale();
  const { capabilities } = useDeployment();
  /** A stored code in the reader's language, or the code itself when it has no label. */
  const label = (key: string, fallback: string) => {
    const r = t(key as MessageKey);
    return r === key ? fallback : r;
  };
  const [ready, setReady] = useState(false);
  const [leases, setLeases] = useState<any[]>([]);
  const [leaseId, setLeaseId] = useState('');
  const [docs, setDocs] = useState<any[]>([]);
  const [type, setType] = useState('lease_agreement');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [signFor, setSignFor] = useState<string | null>(null);
  const [signerEmail, setSignerEmail] = useState('');
  const [signerName, setSignerName] = useState('');

  useEffect(() => {
    if (!auth.get()) { router.replace('/login'); return; }
    setReady(true);
    // Arriving from Print and sign (/documents?lease=<agreement ref>): open THAT
    // lease, with "signed lease" picked, so the scan is filed in one step
    // rather than after hunting for the lease in a list of hundreds.
    const ref = new URLSearchParams(window.location.search).get('lease');
    Promise.all([api.rentRoll(), ref ? api.leaseAgreements().catch(() => []) : Promise.resolve([])])
      .then(([rr, agrs]: [any[], any[]]) => {
        setLeases(rr);
        const fromRef = ref ? (agrs.find((a) => a.ref === ref)?.leaseId ?? (rr.some((l) => l.lease_id === ref) ? ref : null)) : null;
        const pick = (fromRef && rr.find((l) => l.lease_id === fromRef)) || rr[0];
        if (fromRef) setType('signed_lease');
        if (pick) { setLeaseId(pick.lease_id); loadDocs(pick.lease_id); }
      })
      .catch((e) => setErr(e.message));
  }, []);

  const loadDocs = async (id: string) => {
    setErr('');
    try { setDocs(await api.listDocuments('lease', id)); } catch (e: any) { setErr(e.message); }
  };
  const onLease = (id: string) => { setLeaseId(id); loadDocs(id); };

  const add = async () => {
    if (!leaseId) return;
    setBusy(true); setErr(''); setMsg('');
    const file = fileRef.current?.files?.[0];
    const filename = file?.name ?? `${type}.pdf`;
    const contentType = file?.type || 'application/pdf';
    try {
      const { documentId, uploadUrl } = await api.docUploadUrl({ ownerType: 'lease', ownerId: leaseId, type, filename, contentType });
      if (file && uploadUrl) {
        // In production this PUTs straight to object storage. The dev local driver
        // may not accept the PUT — we tolerate that and still register the doc.
        try { await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': contentType }, body: file }); } catch { /* dev stub */ }
      }
      await api.docConfirm(documentId);
      if (fileRef.current) fileRef.current.value = '';
      setMsg(t('documents.registered'));
      await loadDocs(leaseId);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  const download = async (id: string) => {
    setErr('');
    try { const url = await api.docDownloadUrl(id); window.open(url as any, '_blank'); }
    catch (e: any) { setErr(e.message); }
  };
  const openSign = (id: string) => { setSignerEmail(''); setSignerName(''); setSignFor(id); };
  const sign = async () => {
    if (!signFor || !signerEmail) return;
    setErr(''); setMsg(''); setBusy(true);
    try {
      const r = await api.requestSignature(signFor, signerEmail, signerName || undefined);
      setSignFor(null);
      setMsg(t('documents.signatureRequested', { url: r.signUrl }));
      await loadDocs(leaseId);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  if (!ready) return null;

  return (
    <div>
      <PageHeader title={t('documents.title')} subtitle={capabilities.eSignature ? t('documents.subtitle') : t('documents.subtitleNoEsign')} />
      {err && <div className="mb-4 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}
      {msg && <div className="mb-4 break-words rounded-xl px-3 py-2 text-sm text-brand" style={{ background: 'color-mix(in srgb, var(--brand) 12%, transparent)' }}>{msg}</div>}

      <GlassCard>
        <div className="mb-3 font-heading text-lg font-bold">{t('documents.add')}</div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[200px] flex-1">
            <Field label={t('documents.field.lease')}>
              <select className="input" value={leaseId} onChange={(e) => onLease(e.target.value)}>
                {leases.length === 0 && <option value="">{t('documents.noLeases')}</option>}
                {leases.map((l) => <option key={l.lease_id} value={l.lease_id}>{l.unit}</option>)}
              </select>
            </Field>
          </div>
          <div className="w-48">{/* The value is a document-type code sent to the API, so the input's
              content is data and is not translated — only its label. */}
          <Field label={t('documents.field.type')}>
            <select className="input" value={type} onChange={(e) => setType(e.target.value)}>
              {DOC_TYPES.map((dt) => <option key={dt} value={dt}>{t(`documents.type.${dt}`)}</option>)}
            </select>
          </Field></div>
          <div className="w-56"><Field label={t('documents.field.file')}><input ref={fileRef} type="file" className="input !py-2" /></Field></div>
          <Button onClick={add} loading={busy} disabled={!leaseId}><Upload size={16} /> {t('documents.addButton')}</Button>
        </div>
      </GlassCard>

      <GlassCard className="mt-4 !p-0 overflow-hidden">
        <div className="px-5 pt-5 font-heading text-lg font-bold">{t('documents.listTitle')}</div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-wide text-muted">
              <th className="px-5 py-3 font-semibold">{t('documents.th.file')}</th><th className="px-5 py-3 font-semibold">{t('documents.th.type')}</th><th className="px-5 py-3 font-semibold">{t('documents.th.version')}</th><th className="px-5 py-3 font-semibold">{t('documents.th.status')}</th><th className="px-5 py-3"></th>
            </tr></thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.id} className="border-t border-line hover:bg-black/[0.02]">
                  <td className="px-5 py-3 font-medium">{d.filename}</td>
                  <td className="px-5 py-3 text-muted">{label(`documents.type.${d.type}`, d.type)}</td>
                  <td className="px-5 py-3">{t('documents.version', { version: d.version })}</td>
                  {/* Only `stored` has a translation; any other status the API
                      sends renders as itself. */}
                  <td className="px-5 py-3"><Badge tone={d.status === 'stored' ? 'success' : 'muted'}>{label(`documents.status.${d.status}`, d.status)}</Badge></td>
                  <td className="px-5 py-3">
                    <div className="flex gap-2">
                      <Button variant="ghost" onClick={() => download(d.id)}><Download size={15} /> {t('documents.download')}</Button>
                      {/* No e-signature on an on-site build: the lease is signed on paper
                          and the scan filed here, so the button would only fail. */}
                      {capabilities.eSignature && (
                        <Button variant="ghost" onClick={() => openSign(d.id)}><PenLine size={15} /> {t('documents.sendToSign')}</Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {docs.length === 0 && <tr><td colSpan={5}><EmptyState>{t('documents.empty')}</EmptyState></td></tr>}
            </tbody>
          </table>
        </div>
      </GlassCard>

      <Modal open={!!signFor} onClose={() => setSignFor(null)} title={t('documents.signModalTitle')}
        footer={<>
          <Button variant="ghost" onClick={() => setSignFor(null)} disabled={busy}>{t('common.cancel')}</Button>
          <Button onClick={sign} loading={busy} disabled={!signerEmail}><PenLine size={15} /> {t('documents.requestSignature')}</Button>
        </>}>
        <div className="space-y-4">
          <Field label={t('documents.field.signerEmail')}><input className="input" type="email" value={signerEmail} onChange={(e) => setSignerEmail(e.target.value)} placeholder={t('documents.field.signerEmailPlaceholder')} /></Field>
          <Field label={t('documents.field.signerName')}><input className="input" value={signerName} onChange={(e) => setSignerName(e.target.value)} /></Field>
        </div>
      </Modal>
    </div>
  );
}
