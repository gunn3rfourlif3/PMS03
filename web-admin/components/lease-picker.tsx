'use client';
import { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';
import { api } from '@/lib/api';
import { Badge, Button } from './ui';
import { useLocale } from './locale-provider';

/** Find a lease by unit, property or tenant (ended leases too). Used by New invoice and quotes. */
export default function LeasePicker({ value, onChange }: { value: any | null; onChange: (lease: any | null) => void }) {
  const { t } = useLocale();
  const [q, setQ] = useState('');
  const [options, setOptions] = useState<any[]>([]);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (value) return;
    const h = setTimeout(() => { api.invoiceLeaseOptions(q).then(setOptions).catch((e) => setErr(e.message)); }, q ? 250 : 0);
    return () => clearTimeout(h);
  }, [q, value]);

  if (value) {
    return (
      <div className="flex items-start justify-between gap-3 rounded-xl border border-line px-4 py-3">
        <div>
          <div className="font-medium text-ink">{value.tenantName || t('invoices.form.noTenantName')}</div>
          <div className="text-sm text-muted">{value.unitLabel}{value.propertyName && !String(value.unitLabel).startsWith(value.propertyName) ? ` · ${value.propertyName}` : ''}</div>
          {value.canEmail === false && <div className="mt-1 text-xs text-danger">{t('invoices.form.cannotEmail')}</div>}
        </div>
        <Button variant="ghost" onClick={() => { onChange(null); setQ(''); }}><X size={14} /> {t('invoices.form.change')}</Button>
      </div>
    );
  }
  return (
    <>
      {err && <div className="mb-2 text-sm text-danger">{err}</div>}
      <label className="relative block">
        <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
        <input className="input !pl-9" autoFocus value={q} placeholder={t('invoices.form.leaseSearch')} aria-label={t('invoices.form.leaseSearch')} onChange={(e) => setQ(e.target.value)} />
      </label>
      <p className="mt-2 text-xs text-muted">{t('invoices.form.clickLease')}</p>
      <ul className="mt-1 max-h-72 space-y-1 overflow-y-auto">
        {options.map((o) => (
          <li key={o.id}>
            <button type="button" onClick={() => onChange(o)}
              className="group flex w-full items-center justify-between gap-3 rounded-lg border border-line px-3 py-2 text-left text-sm transition hover:border-[color:var(--brand)] hover:bg-black/[0.03]">
              <span><span className="font-medium text-ink">{o.unitLabel}</span>{o.tenantName && <span className="text-muted"> · {o.tenantName}</span>}</span>
              <span className="flex items-center gap-2">
                {o.status !== 'active' && <Badge tone="muted">{t('invoices.form.leaseEnded')}</Badge>}
                <span className="text-xs font-semibold text-brand opacity-60 group-hover:opacity-100">{t('invoices.form.select')} →</span>
              </span>
            </button>
          </li>
        ))}
        {options.length === 0 && <li className="px-3 py-2 text-sm text-muted">{t('invoices.form.noLeases')}</li>}
      </ul>
    </>
  );
}
