'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Plus, Save } from 'lucide-react';
import { api, auth } from '@/lib/api';
import { GlassCard, PageHeader, Button, Badge, EmptyState } from '@/components/ui';
import { useLocale } from '@/components/locale-provider';
import type { CatalogueItem, VatType } from '@/components/line-editor';
import type { MessageKey } from '@shared/i18n';

/**
 * The agency's items: what it charges for again and again, with a default
 * rate and VAT, picked onto invoice and quote lines. Deactivate rather than
 * delete — old invoices name them.
 */
export default function ItemsPage() {
  const router = useRouter();
  const { t, money } = useLocale();
  const [rows, setRows] = useState<CatalogueItem[] | null>(null);
  const [vatRegistered, setVatRegistered] = useState(false);
  const [edit, setEdit] = useState<Partial<CatalogueItem> & { rateText?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = () => api.invoiceItems(true).then(setRows).catch((e) => setErr(e.message));
  useEffect(() => {
    if (!auth.get()) { router.replace('/login'); return; }
    load();
    api.vatSettings().then((v) => setVatRegistered(!!v?.registered)).catch(() => undefined);
    // eslint-disable-next-line
  }, []);

  const save = async () => {
    if (!edit) return;
    setBusy(true); setErr('');
    const body = { code: edit.code ?? '', name: edit.name ?? '', description: edit.description ?? '', rate: edit.rateText ?? String(edit.rate ?? ''), vatType: edit.vatType ?? (vatRegistered ? 'standard' : 'none'), active: edit.active ?? true };
    try {
      if (edit.id) await api.updateInvoiceItem(edit.id, body); else await api.createInvoiceItem(body);
      setEdit(null); await load();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const toggle = async (it: CatalogueItem) => {
    setErr('');
    try { await api.updateInvoiceItem(it.id, { ...it, active: !it.active }); await load(); } catch (e: any) { setErr(e.message); }
  };
  const vatOptions: VatType[] = vatRegistered ? ['standard', 'zero', 'exempt'] : ['none', 'zero', 'exempt'];

  return (
    <div className="max-w-5xl">
      <Link href="/invoices" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft size={14} /> {t('invoices.back')}</Link>
      <PageHeader back={false} title={t('items.title')} subtitle={t('items.subtitle')}
        action={<Button onClick={() => setEdit({ active: true, vatType: vatRegistered ? 'standard' : 'none' })}><Plus size={15} /> {t('items.add')}</Button>} />
      {err && <div className="mb-4 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}

      {edit && (
        <GlassCard className="mb-4" data-print-hide>
          <div className="grid gap-3 sm:grid-cols-[8rem_1fr_1fr_8rem_9rem]">
            <label className="flex flex-col gap-1 text-xs text-muted">{t('items.code')}<input className="input" value={edit.code ?? ''} maxLength={40} onChange={(e) => setEdit({ ...edit, code: e.target.value })} /></label>
            <label className="flex flex-col gap-1 text-xs text-muted">{t('items.name')}<input className="input" value={edit.name ?? ''} maxLength={120} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
            <label className="flex flex-col gap-1 text-xs text-muted">{t('items.description')}<input className="input" value={edit.description ?? ''} maxLength={200} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></label>
            <label className="flex flex-col gap-1 text-xs text-muted">{t('items.rate')}<input className="input text-right tabular-nums" inputMode="decimal" value={edit.rateText ?? (edit.rate !== undefined ? String(edit.rate) : '')} onChange={(e) => setEdit({ ...edit, rateText: e.target.value })} /></label>
            <label className="flex flex-col gap-1 text-xs text-muted">{t('lines.vat')}
              <select className="input" value={edit.vatType ?? 'none'} onChange={(e) => setEdit({ ...edit, vatType: e.target.value as VatType })}>
                {vatOptions.map((v) => <option key={v} value={v}>{t(`lines.vat.${v}` as MessageKey)}</option>)}
              </select></label>
          </div>
          <div className="mt-3 flex gap-2">
            <Button onClick={save} loading={busy}><Save size={15} /> {t('items.save')}</Button>
            <Button variant="ghost" onClick={() => setEdit(null)}>{t('common.cancel')}</Button>
          </div>
        </GlassCard>
      )}

      <GlassCard className="!p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-wide text-muted">
              <th className="px-5 py-3 font-semibold">{t('items.code')}</th>
              <th className="px-5 py-3 font-semibold">{t('items.name')}</th>
              <th className="px-5 py-3 font-semibold">{t('items.description')}</th>
              <th className="px-5 py-3 text-right font-semibold">{t('items.rate')}</th>
              <th className="px-5 py-3 font-semibold">{t('lines.vat')}</th>
              <th className="px-5 py-3"></th>
            </tr></thead>
            <tbody>
              {(rows ?? []).map((it) => (
                <tr key={it.id} className={`border-t border-line ${it.active ? '' : 'opacity-50'}`}>
                  <td className="px-5 py-3 font-mono text-xs">{it.code || t('common.none')}</td>
                  <td className="px-5 py-3 font-medium text-ink">{it.name} {!it.active && <Badge tone="muted">{t('items.inactive')}</Badge>}</td>
                  <td className="px-5 py-3 text-muted">{it.description}</td>
                  <td className="px-5 py-3 text-right tabular-nums">{money(it.rate)}</td>
                  <td className="px-5 py-3">{t(`lines.vat.${it.vatType}` as MessageKey)}</td>
                  <td className="px-5 py-3 text-right">
                    <Button variant="ghost" onClick={() => setEdit({ ...it })}>{t('items.edit')}</Button>
                    <Button variant="ghost" onClick={() => toggle(it)}>{it.active ? t('items.deactivate') : t('items.activate')}</Button>
                  </td>
                </tr>
              ))}
              {rows && rows.length === 0 && <tr><td colSpan={6}><EmptyState>{t('items.empty')}</EmptyState></td></tr>}
            </tbody>
          </table>
        </div>
      </GlassCard>
    </div>
  );
}
