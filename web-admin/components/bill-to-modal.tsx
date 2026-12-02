'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { Button, Field, Modal } from './ui';
import { useLocale } from './locale-provider';

/**
 * Who a lease's invoices are addressed to, for a company tenant: registered
 * name, VAT number and address. SARS needs these on a tax invoice over
 * R5,000. Applies to invoices issued from now on; issued ones keep theirs.
 */
export default function BillToModal({ leaseId, onClose, onSaved }: { leaseId: string | null; onClose: () => void; onSaved?: () => void }) {
  const { t } = useLocale();
  const [info, setInfo] = useState<any>(null);
  const [name, setName] = useState('');
  const [vatNumber, setVatNumber] = useState('');
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!leaseId) return;
    setInfo(null); setErr('');
    api.leaseBilling(leaseId).then((r: any) => {
      setInfo(r);
      setName(r.billTo?.name ?? ''); setVatNumber(r.billTo?.vatNumber ?? ''); setAddress(r.billTo?.address ?? '');
    }).catch((e: any) => setErr(e.message));
  }, [leaseId]);

  const vatOk = !vatNumber.trim() || /^4\d{9}$/.test(vatNumber.replace(/\s+/g, ''));
  const save = async () => {
    if (!leaseId || !vatOk) return;
    setBusy(true); setErr('');
    try { await api.setLeaseBilling(leaseId, { name, vatNumber, address }); onSaved?.(); onClose(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <Modal open={!!leaseId} onClose={onClose} title={t('billTo.title')}
      footer={<div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button onClick={() => void save()} loading={busy} disabled={busy || !info || !vatOk}>{t('billTo.save')}</Button>
      </div>}>
      {err && <div className="mb-3 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}
      {info && (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted">
            <b className="text-ink">{info.unitLabel}</b>{info.tenantName ? ` · ${info.tenantName}` : ''}
            {info.commercial && <span className="ml-2 chip">{t('billTo.commercial')}</span>}
          </p>
          <p className="text-xs text-muted">{t('billTo.blurb')}</p>
          <Field label={t('billTo.name')}>
            <input className="input" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} placeholder={info.tenantName ?? ''} />
          </Field>
          <Field label={t('billTo.vat')}>
            <input className="input" inputMode="numeric" value={vatNumber} onChange={(e) => setVatNumber(e.target.value)} placeholder="4123456789" />
            {!vatOk && <div className="field-error">{t('billTo.vatBad')}</div>}
          </Field>
          <Field label={t('billTo.address')}>
            <textarea className="input min-h-[96px]" value={address} maxLength={400} onChange={(e) => setAddress(e.target.value)} />
          </Field>
          <p className="text-xs text-muted">{t('billTo.fromNow')}</p>
        </div>
      )}
    </Modal>
  );
}
