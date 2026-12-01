'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, auth } from '@/lib/api';
import { Button, Field, GlassCard, PageHeader } from '@/components/ui';
import LeasePicker from '@/components/lease-picker';
import { useLocale } from '@/components/locale-provider';

const saToday = () => new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);

/**
 * A receipt made by hand, for money with no payment in the system (a deposit
 * in cash, an outside customer). It is a document only: it does not settle an
 * invoice — Record payment does that, and can make its own receipt.
 */
export default function NewReceiptPage() {
  const router = useRouter();
  const { t } = useLocale();
  const [lease, setLease] = useState<any | null>(null);
  const [noLease, setNoLease] = useState(false);
  const [receivedFrom, setReceivedFrom] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const [receivedOn, setReceivedOn] = useState(saToday());
  const [reference, setReference] = useState('');
  const [description, setDescription] = useState('');
  const [email, setEmail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => { if (!auth.get()) router.replace('/login'); /* eslint-disable-next-line */ }, []);
  useEffect(() => { if (lease && !receivedFrom) setReceivedFrom(lease.tenantName ?? ''); /* eslint-disable-next-line */ }, [lease]);

  const problems: string[] = [];
  if (!lease && !noLease) problems.push(t('receipts.problem.lease'));
  if (!receivedFrom.trim()) problems.push(t('receipts.problem.from'));
  if (!(Number(amount) > 0)) problems.push(t('receipts.problem.amount'));

  const save = async () => {
    if (problems.length) return;
    setBusy(true); setErr('');
    try {
      const r = await api.createReceipt({
        leaseId: noLease ? null : lease?.id, receivedFrom, amount: Number(amount), method, receivedOn,
        reference, description, email: email && !noLease,
      });
      router.push(`/receipts/${r.id}`);
    } catch (e: any) { setErr(e.message); setBusy(false); }
  };

  return (
    <div className="max-w-3xl">
      <PageHeader title={t('receipts.new')} subtitle={t('receipts.newSubtitle')} printable={false} />
      {err && <div className="mb-4 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}
      <GlassCard className="mb-5 p-5">
        <h2 className="mb-3 font-heading text-[16px] text-ink">{t('receipts.form.who')}</h2>
        <label className="mb-3 flex items-center gap-2 text-sm text-muted">
          <input type="checkbox" checked={noLease} onChange={(e) => { setNoLease(e.target.checked); if (e.target.checked) setLease(null); }} />
          {t('receipts.form.noLease')}
        </label>
        {!noLease && <LeasePicker value={lease} onChange={setLease} />}
        <div className="mt-4">
          <Field label={t('receipts.form.from')}>
            <input className="input" value={receivedFrom} onChange={(e) => setReceivedFrom(e.target.value)} maxLength={200} />
          </Field>
        </div>
      </GlassCard>
      <GlassCard className="mb-5 p-5">
        <h2 className="mb-3 font-heading text-[16px] text-ink">{t('receipts.form.what')}</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('payment.amount')}>
            <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label={t('payment.receivedOn')}>
            <input className="input" type="date" max={saToday()} value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} />
          </Field>
          <Field label={t('payment.method')}>
            <select className="input" value={method} onChange={(e) => setMethod(e.target.value)}>
              {['cash', 'eft', 'card', 'other'].map((m) => <option key={m} value={m}>{t(`receipts.method.${m}` as any)}</option>)}
            </select>
          </Field>
          <Field label={t('payment.reference')}>
            <input className="input" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} />
          </Field>
        </div>
        <div className="mt-3">
          <Field label={t('receipts.form.for')}>
            <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} placeholder={t('receipts.form.forHint')} />
          </Field>
        </div>
        <p className="mt-3 text-xs text-muted">{t('receipts.form.noPosting')}</p>
      </GlassCard>
      <div className="flex flex-wrap items-center gap-3">
        {!noLease && (
          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} /> {t('receipts.emailToTenant')}
          </label>
        )}
        <Button className="ml-auto" loading={busy} disabled={busy} onClick={() => void save()}>{t('receipts.save')}</Button>
      </div>
      {problems.length > 0 && (
        <ul className="mt-3 list-disc pl-5 text-right text-xs text-danger" style={{ listStylePosition: 'inside' }}>
          {problems.map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}
    </div>
  );
}
