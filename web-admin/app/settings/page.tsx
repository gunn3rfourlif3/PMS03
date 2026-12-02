'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Palette, Type, Phone, ImageIcon, Save, FileText, Upload, Trash2, ExternalLink, Building2, Receipt, Zap, Landmark } from 'lucide-react';
import { api, auth } from '@/lib/api';
import { applyTheme } from '@/lib/branding';
import { GlassCard, PageHeader, Button, Field } from '@/components/ui';
import { useLocale } from '@/components/locale-provider';
import { useStaffAccess } from '@/components/staff-access';
import { ZA_BANKS } from '@/lib/za-banks';
import type { MessageKey } from '@shared/i18n';

/* `key` is the branding field name sent to the API; the label is now derived
   from it (`settings.color.<key>`) rather than carried alongside. */
const COLORS = [
  'brand', 'onBrand', 'accent', 'tint', 'ink', 'muted',
  'line', 'bg', 'card', 'danger', 'dangerBg', 'success',
] as const;

export default function SettingsPage() {
  const router = useRouter();
  const { t } = useLocale();
  const [ready, setReady] = useState(false);
  const [b, setB] = useState<any>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [tpl, setTpl] = useState<string | null>(null);
  const [placeholders, setPlaceholders] = useState<string[]>([]);
  const [tplBusy, setTplBusy] = useState(false);
  const [tplMsg, setTplMsg] = useState('');
  const [leaseFileUrl, setLeaseFileUrl] = useState('');
  const [leaseBusy, setLeaseBusy] = useState(false);
  const leaseFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!auth.get()) { router.replace('/login'); return; }
    api.brandingSettings().then((res) => { setB(res); setReady(true); }).catch((e) => { setErr(e.message); setReady(true); });
    api.getLeaseTemplate().then((res) => { setTpl(res.template ?? ''); setPlaceholders(res.placeholders ?? []); setLeaseFileUrl(res.templateFileUrl ?? ''); }).catch(() => setTpl(''));
  }, []);

  const saveTpl = async () => {
    setTplBusy(true); setTplMsg(''); setErr('');
    try { await api.setLeaseTemplate(tpl ?? ''); setTplMsg(t('settings.templateSaved')); }
    catch (e: any) { setErr(e.message); } finally { setTplBusy(false); }
  };
  const uploadLease = async (file?: File) => {
    if (!file) return;
    setLeaseBusy(true); setTplMsg(''); setErr('');
    try { const res = await api.uploadLeaseTemplateFile(file); setLeaseFileUrl(res.templateFileUrl); setTplMsg(t('settings.leaseUploaded')); }
    catch (e: any) { setErr(e.message); } finally { setLeaseBusy(false); if (leaseFileRef.current) leaseFileRef.current.value = ''; }
  };
  const removeLease = async () => {
    setLeaseBusy(true); setErr('');
    try { await api.clearLeaseTemplateFile(); setLeaseFileUrl(''); setTplMsg(t('settings.leaseRemoved')); }
    catch (e: any) { setErr(e.message); } finally { setLeaseBusy(false); }
  };

  if (!ready) return null;
  if (!b) return <div><PageHeader title={t('settings.title')} printable={false} /><div className="rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err || t('settings.loadFailed')}</div></div>;

  const setColor = (k: string, v: string) => setB({ ...b, colors: { ...b.colors, [k]: v } });
  const setFont = (k: string, v: string) => setB({ ...b, font: { ...b.font, [k]: v } });
  const setContact = (k: string, v: string) => setB({ ...b, contact: { ...b.contact, [k]: v } });
  const setLogo = (k: string, v: string) => setB({ ...b, logo: { ...b.logo, [k]: v } });

  const save = async () => {
    setBusy(true); setErr(''); setMsg('');
    try {
      const updated = await api.updateBranding({ tagline: b.tagline, logo: b.logo, colors: b.colors, font: b.font, contact: b.contact });
      setB(updated); applyTheme(updated);
      setMsg(t('settings.saved'));
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <div>
      <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} printable={false}
        action={<Button onClick={save} loading={busy}><Save size={16} /> {t('settings.save')}</Button>} />
      {err && <div className="mb-4 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}
      {msg && <div className="mb-4 rounded-xl px-3 py-2 text-sm text-brand" style={{ background: 'color-mix(in srgb, var(--brand) 12%, transparent)' }}>{msg}</div>}

      <PortfolioSize />

      <div className="grid gap-4 lg:grid-cols-2">
        <GlassCard>
          <div className="mb-4 flex items-center gap-2 font-heading text-lg font-bold"><ImageIcon size={18} /> {t('settings.identity')}</div>
          <div className="space-y-3">
            <Field label={t('settings.field.displayName')}><input className="input" value={b.logo?.text ?? ''} onChange={(e) => setLogo('text', e.target.value)} /></Field>
            <Field label={t('settings.field.tagline')}><input className="input" value={b.tagline ?? ''} onChange={(e) => setB({ ...b, tagline: e.target.value })} /></Field>
            <Field label={t('settings.field.logoUrl')}><input className="input" value={b.logo?.imageUrl ?? ''} onChange={(e) => setLogo('imageUrl', e.target.value)} placeholder="https://.../logo.png" /></Field>
            <Field label={t('settings.field.logoInverseUrl')}><input className="input" value={b.logo?.inverseUrl ?? ''} onChange={(e) => setLogo('inverseUrl', e.target.value)} placeholder="https://.../logo-dark.png" /></Field>
            <Field label={t('settings.field.markUrl')}><input className="input" value={b.logo?.markUrl ?? ''} onChange={(e) => setLogo('markUrl', e.target.value)} placeholder="https://.../mark.svg" /></Field>
          </div>
        </GlassCard>

        <GlassCard>
          <div className="mb-4 flex items-center gap-2 font-heading text-lg font-bold"><Type size={18} /> {t('settings.typography')}</div>
          <div className="space-y-3">
            <Field label={t('settings.field.bodyFont')}><input className="input" value={b.font?.family ?? ''} onChange={(e) => setFont('family', e.target.value)} /></Field>
            <Field label={t('settings.field.headingFont')}><input className="input" value={b.font?.headingFamily ?? ''} onChange={(e) => setFont('headingFamily', e.target.value)} /></Field>
            <Field label={t('settings.field.webFontUrl')}><input className="input" value={b.font?.webUrl ?? ''} onChange={(e) => setFont('webUrl', e.target.value)} placeholder="https://fonts.googleapis.com/css2?family=Poppins..." /></Field>
          </div>
        </GlassCard>
      </div>

      <GlassCard className="mt-4">
        <div className="mb-4 flex items-center gap-2 font-heading text-lg font-bold"><Palette size={18} /> {t('settings.colors')}</div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {COLORS.map((key) => (
            <div key={key}>
              <span className="field-label">{t(`settings.color.${key}` as MessageKey)}</span>
              <div className="flex items-center gap-2">
                <input type="color" className="h-10 w-11 cursor-pointer rounded-lg border border-line bg-transparent p-1" value={b.colors?.[key] ?? '#000000'} onChange={(e) => setColor(key, e.target.value)} />
                <input className="input" value={b.colors?.[key] ?? ''} onChange={(e) => setColor(key, e.target.value)} />
              </div>
            </div>
          ))}
        </div>
      </GlassCard>

      <GlassCard className="mt-4">
        <div className="mb-4 flex items-center gap-2 font-heading text-lg font-bold"><Phone size={18} /> {t('settings.contact')}</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('settings.field.email')}><input className="input" value={b.contact?.email ?? ''} onChange={(e) => setContact('email', e.target.value)} /></Field>
          <Field label={t('settings.field.phone')}><input className="input" value={b.contact?.phone ?? ''} onChange={(e) => setContact('phone', e.target.value)} /></Field>
          <Field label={t('settings.field.website')}><input className="input" value={b.contact?.website ?? ''} onChange={(e) => setContact('website', e.target.value)} /></Field>
          <Field label={t('settings.field.address')}><input className="input" value={b.contact?.address ?? ''} onChange={(e) => setContact('address', e.target.value)} /></Field>
        </div>
      </GlassCard>

      <VatCard />
      <InvoiceNumberingCard />
      <BankingCard />
      <UtilitiesBillingCard />

      <GlassCard className="mt-4">
        <div className="mb-1 flex items-center gap-2 font-heading text-lg font-bold"><FileText size={18} /> {t('settings.lease')}</div>
        <p className="mb-4 text-sm text-muted">{t('settings.leaseBlurb')}</p>
        {tplMsg && <div className="mb-3 rounded-xl px-3 py-2 text-sm text-brand" style={{ background: 'color-mix(in srgb, var(--brand) 12%, transparent)' }}>{tplMsg}</div>}

        <input ref={leaseFileRef} type="file" accept="application/pdf,image/*" className="hidden" onChange={(e) => uploadLease(e.target.files?.[0])} />

        {leaseFileUrl ? (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-black/[0.03] px-4 py-3">
            <FileText size={20} className="text-brand" />
            <div className="flex-1">
              <div className="text-sm font-medium text-ink">{t('settings.leaseIsUploaded')}</div>
              <a href={leaseFileUrl} target="_blank" rel="noreferrer" className="text-xs text-brand hover:underline">{t('settings.viewCurrentLease')} <ExternalLink size={11} className="inline" /></a>
            </div>
            <Button variant="ghost" onClick={() => leaseFileRef.current?.click()} loading={leaseBusy}><Upload size={15} /> {t('settings.replace')}</Button>
            <Button variant="ghost" onClick={removeLease} loading={leaseBusy}><Trash2 size={15} /> {t('settings.remove')}</Button>
          </div>
        ) : (
          <Button onClick={() => leaseFileRef.current?.click()} loading={leaseBusy}><Upload size={16} /> {t('settings.uploadLease')}</Button>
        )}

        <details className="mt-5">
          <summary className="cursor-pointer text-sm text-muted hover:text-ink">{t('settings.advancedSummary')}</summary>
          <div className="mt-3">
            {/* The placeholder tokens are literals the template engine matches,
                so they are passed in as values and never translated. */}
            <p className="mb-2 text-sm text-muted">{t('settings.advancedBlurb', { token: '{{tenant_name}}' })}</p>
            <div className="mb-3 flex flex-wrap gap-1.5">
              {placeholders.map((p) => <code key={p} className="rounded-md bg-black/[0.03] px-2 py-1 text-xs text-ink/70">{`{{${p}}}`}</code>)}
            </div>
            <textarea className="input min-h-[200px] font-mono text-[13px]" value={tpl ?? ''} onChange={(e) => setTpl(e.target.value)} placeholder={t('settings.templatePlaceholder', { token: '{{signature}}' })} />
            <div className="mt-3"><Button variant="ghost" onClick={saveTpl} loading={tplBusy}><Save size={15} /> {t('settings.saveTextTemplate')}</Button></div>
          </div>
        </details>
      </GlassCard>
    </div>
  );
}

/**
 * The agency's own portfolio size.
 *
 * FRAMING IS THE FEATURE. This is the figure an agency owner wants about
 * themselves — how much am I managing, across how many buildings — and it
 * reads that way first. The covered count is a second line, additive, and only
 * where the deployment actually has one: `licencedUnits` is null on every
 * subscription deployment, and then there is no licence language on the page
 * at all.
 *
 * Nowhere does this say "usage", "allowance" or "exceeded", and nothing here
 * is styled with --danger. Above the covered count the copy states plainly
 * that nothing is restricted, because nothing is — no code reads this number
 * to block anything. A client who bought the software outright and finds a
 * meter watching them has been given a reason to resent it.
 */
function PortfolioSize() {
  const { t, number } = useLocale();
  const [d, setD] = useState<{ units: number; properties: number; licencedUnits: number | null } | null>(null);

  useEffect(() => {
    // Silent on failure: this is a nice-to-have figure, and an error banner
    // about a unit count on the branding page helps nobody.
    api.licenceState().then(setD).catch(() => {});
  }, []);

  if (!d) return null;

  const cap = d.licencedUnits;
  const note =
    cap === null ? null
      : d.units > cap ? t('settings.portfolio.above', { licenced: number(cap) })
      : d.units >= cap * 0.9 ? t('settings.portfolio.nearing', { licenced: number(cap) })
      : t('settings.portfolio.covered', { licenced: number(cap) });

  return (
    <GlassCard className="mb-4">
      <div className="mb-4 flex items-center gap-2 font-heading text-lg font-bold">
        <Building2 size={18} /> {t('settings.portfolio.title')}
      </div>
      <div className="tabular text-[34px] font-bold leading-none text-ink">{number(d.units)}</div>
      <p className="mt-2 text-sm text-muted">
        {t('settings.portfolio.across', { properties: number(d.properties) })}
      </p>
      {note && <p className="mt-3 max-w-prose text-sm text-muted">{note}</p>}
    </GlassCard>
  );
}

/**
 * VAT registration. Saved on its own (not with the branding form) because it
 * changes what tenants are charged, and the API lets only the owner change it.
 * Registration alone puts no VAT on residential rent: only properties marked
 * commercial carry it.
 */
function VatCard() {
  const { t } = useLocale();
  const [v, setV] = useState<{ registered: boolean; number?: string; legalName?: string; address?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => { api.vatSettings().then(setV).catch(() => setV({ registered: false })); }, []);
  if (!v) return null;

  const save = async () => {
    setBusy(true); setNote(null);
    try { setV(await api.updateVatSettings({ registered: v.registered, number: v.number ?? '', legalName: v.legalName ?? '', address: v.address ?? '' })); setNote({ ok: true, text: t('settings.vat.saved') }); }
    catch (e: any) { setNote({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  };

  return (
    <GlassCard className="mt-4">
      <div className="mb-1 flex items-center gap-2 font-heading text-lg font-bold"><Receipt size={18} /> {t('settings.vat.title')}</div>
      <p className="mb-4 max-w-prose text-sm text-muted">{t('settings.vat.blurb')}</p>
      {note && <div className={`mb-3 rounded-xl px-3 py-2 text-sm ${note.ok ? 'text-brand' : 'bg-dangerbg text-danger'}`} style={note.ok ? { background: 'color-mix(in srgb, var(--brand) 12%, transparent)' } : undefined}>{note.text}</div>}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={v.registered} onChange={(e) => setV({ ...v, registered: e.target.checked })} />
          {t('settings.vat.registered')}
        </label>
        <Field label={t('settings.vat.number')}>
          <input className="input" inputMode="numeric" value={v.number ?? ''} disabled={!v.registered} onChange={(e) => setV({ ...v, number: e.target.value })} placeholder="4123456789" />
        </Field>
        <Field label={t('settings.vat.legalName')}>
          <input className="input" value={v.legalName ?? ''} disabled={!v.registered} maxLength={200} onChange={(e) => setV({ ...v, legalName: e.target.value })} />
        </Field>
        <Field label={t('settings.vat.address')}>
          <textarea className="input min-h-[96px]" value={v.address ?? ''} disabled={!v.registered} maxLength={400} onChange={(e) => setV({ ...v, address: e.target.value })} />
        </Field>
      </div>
      <p className="mt-2 text-xs text-muted">{t('settings.vat.legalHint')}</p>
      <div className="mt-3"><Button variant="ghost" onClick={save} loading={busy}><Save size={15} /> {t('settings.vat.save')}</Button></div>
    </GlassCard>
  );
}

/**
 * Invoice numbering and the rent due day. Owner only (the API refuses others).
 * Continuous numbering carries on an existing sequence, e.g. INV0000213 after
 * INV0000212 from the old system; the next number can only move forward.
 */
function InvoiceNumberingCard() {
  const { t } = useLocale();
  const [v, setV] = useState<{ numberPrefix?: string; numberFormat: 'yearly' | 'continuous'; dueDay: number } | null>(null);
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { api.invoicingSettings().then(setV).catch(() => setV(null)); }, []);
  if (!v) return null;
  const prefix = (v.numberPrefix ?? '').toUpperCase() || 'INV';
  const example = v.numberFormat === 'continuous'
    ? `${prefix}${String(Number(next) || 1).padStart(7, '0')}`
    : `${prefix}-${new Date().getFullYear()}-000001`;
  const save = async () => {
    setBusy(true); setNote(null);
    try {
      const r = await api.updateInvoicingSettings({
        numberPrefix: v.numberPrefix, numberFormat: v.numberFormat, dueDay: v.dueDay,
        ...(v.numberFormat === 'continuous' && next.trim() ? { continueFrom: Number(next) } : {}),
      });
      setV(r); setNext(''); setNote({ ok: true, text: t('settings.numbering.saved') });
    } catch (e: any) { setNote({ ok: false, text: e.message }); } finally { setBusy(false); }
  };
  return (
    <GlassCard className="mt-4">
      <div className="mb-1 flex items-center gap-2 font-heading text-lg font-bold"><FileText size={18} /> {t('settings.numbering.title')}</div>
      <p className="mb-4 max-w-prose text-sm text-muted">{t('settings.numbering.blurb')}</p>
      {note && <div className={`mb-3 rounded-xl px-3 py-2 text-sm ${note.ok ? 'text-brand' : 'bg-dangerbg text-danger'}`} style={note.ok ? { background: 'color-mix(in srgb, var(--brand) 12%, transparent)' } : undefined}>{note.text}</div>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('settings.numbering.prefix')}>
          <input className="input" value={v.numberPrefix ?? ''} maxLength={10} onChange={(e) => setV({ ...v, numberPrefix: e.target.value.toUpperCase() })} />
        </Field>
        <Field label={t('settings.numbering.format')}>
          <select className="input" value={v.numberFormat} onChange={(e) => setV({ ...v, numberFormat: e.target.value as any })}>
            <option value="yearly">{t('settings.numbering.yearly')}</option>
            <option value="continuous">{t('settings.numbering.continuous')}</option>
          </select>
        </Field>
        {v.numberFormat === 'continuous' && (
          <Field label={t('settings.numbering.next')}>
            <input className="input" inputMode="numeric" value={next} placeholder="213" onChange={(e) => setNext(e.target.value.replace(/\D/g, ''))} />
          </Field>
        )}
        <Field label={t('settings.numbering.dueDay')}>
          <select className="input" value={v.dueDay} onChange={(e) => setV({ ...v, dueDay: Number(e.target.value) })}>
            <option value={0}>{t('settings.numbering.monthEnd')}</option>
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{t('settings.numbering.day', { day: d })}</option>)}
          </select>
        </Field>
      </div>
      <p className="mt-3 text-xs text-muted">{t('settings.numbering.example', { example })}</p>
      <p className="mt-1 text-xs text-muted">{t('settings.numbering.accountant')}</p>
      <div className="mt-3"><Button variant="ghost" onClick={save} loading={busy}><Save size={15} /> {t('settings.numbering.save')}</Button></div>
    </GlassCard>
  );
}

/**
 * Utilities on rent invoices. Off unless the owner turns it on: it starts
 * charging tenants. Saves immediately on toggle — one switch, one meaning.
 */
function UtilitiesBillingCard() {
  const { t } = useLocale();
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => { api.invoicingSettings().then((r) => setOn(!!r.billUtilities)).catch(() => setOn(false)); }, []);
  if (on === null) return null;

  const toggle = async (next: boolean) => {
    setBusy(true); setNote(null);
    try { const r = await api.updateInvoicingSettings({ billUtilities: next }); setOn(!!r.billUtilities); setNote({ ok: true, text: t('settings.utilities.saved') }); }
    catch (e: any) { setNote({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  };

  return (
    <GlassCard className="mt-4">
      <div className="mb-1 flex items-center gap-2 font-heading text-lg font-bold"><Zap size={18} /> {t('settings.utilities.title')}</div>
      <p className="mb-4 max-w-prose text-sm text-muted">{t('settings.utilities.blurb')}</p>
      {note && <div className={`mb-3 rounded-xl px-3 py-2 text-sm ${note.ok ? 'text-brand' : 'bg-dangerbg text-danger'}`} style={note.ok ? { background: 'color-mix(in srgb, var(--brand) 12%, transparent)' } : undefined}>{note.text}</div>}
      <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
        <input type="checkbox" checked={on} disabled={busy} onChange={(e) => toggle(e.target.checked)} />
        {t('settings.utilities.bill')}
      </label>
    </GlassCard>
  );
}

/**
 * The account tenants pay into, printed under "How to pay" on every invoice.
 * Only the owner can change it (the API refuses anyone else): a changed
 * account number is how payment fraud starts, so the card says who changed it
 * last and when. Picking a bank fills its universal branch code.
 */
function BankingCard() {
  const { t, date } = useLocale();
  const { isOwner } = useStaffAccess();
  const empty = { bank: '', accountHolder: '', accountType: '', accountNumber: '', branchCode: '' };
  const [v, setV] = useState<typeof empty | null>(null);
  const [meta, setMeta] = useState<{ updatedAt?: string; updatedBy?: string }>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const take = (b: any) => {
    setV(b ? { bank: b.bank ?? '', accountHolder: b.accountHolder ?? '', accountType: b.accountType ?? '', accountNumber: b.accountNumber ?? '', branchCode: b.branchCode ?? '' } : empty);
    setMeta(b ? { updatedAt: b.updatedAt, updatedBy: b.updatedBy } : {});
  };
  useEffect(() => { api.bankingSettings().then((r) => take(r?.banking)).catch(() => take(null)); /* eslint-disable-next-line */ }, []);
  if (!v) return null;

  const pickBank = (name: string) => {
    const known = ZA_BANKS.find((b) => b.name === name);
    setV({ ...v, bank: name, ...(known ? { branchCode: known.branchCode } : {}) });
  };
  const save = async () => {
    setBusy(true); setNote(null);
    try { const r = await api.updateBankingSettings(v); take(r?.banking); setNote({ ok: true, text: t('settings.banking.saved') }); }
    catch (e: any) { setNote({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  };
  const set = (k: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });

  return (
    <GlassCard className="mt-4">
      <div className="mb-1 flex items-center gap-2 font-heading text-lg font-bold"><Landmark size={18} /> {t('settings.banking.title')}</div>
      <p className="mb-4 max-w-prose text-sm text-muted">{t('settings.banking.blurb')}</p>
      {note && <div className={`mb-3 rounded-xl px-3 py-2 text-sm ${note.ok ? 'text-brand' : 'bg-dangerbg text-danger'}`} style={note.ok ? { background: 'color-mix(in srgb, var(--brand) 12%, transparent)' } : undefined}>{note.text}</div>}
      <fieldset disabled={!isOwner} className="grid gap-3 sm:grid-cols-2">
        <Field label={t('settings.banking.bank')}>
          <input className="input" list="za-banks" value={v.bank} onChange={(e) => pickBank(e.target.value)} placeholder="First National Bank (FNB)" />
          <datalist id="za-banks">{ZA_BANKS.map((b) => <option key={b.name} value={b.name} />)}</datalist>
        </Field>
        <Field label={t('settings.banking.accountHolder')}><input className="input" value={v.accountHolder} onChange={set('accountHolder')} /></Field>
        <Field label={t('settings.banking.accountType')}><input className="input" value={v.accountType} onChange={set('accountType')} placeholder={t('settings.banking.accountTypeHint')} /></Field>
        <Field label={t('settings.banking.accountNumber')}><input className="input tabular-nums" inputMode="numeric" value={v.accountNumber} onChange={set('accountNumber')} /></Field>
        <Field label={t('settings.banking.branchCode')}><input className="input tabular-nums" inputMode="numeric" value={v.branchCode} onChange={set('branchCode')} /></Field>
      </fieldset>
      {meta.updatedAt && <p className="mt-3 text-xs text-muted">{t('settings.banking.lastChanged', { who: meta.updatedBy || t('common.none'), when: date(meta.updatedAt) })}</p>}
      {!isOwner && <p className="mt-3 text-xs text-muted">{t('settings.banking.ownerOnly')}</p>}
      {isOwner && <div className="mt-3"><Button variant="ghost" onClick={save} loading={busy}><Save size={15} /> {t('settings.banking.save')}</Button></div>}
    </GlassCard>
  );
}
