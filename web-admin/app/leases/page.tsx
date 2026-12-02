'use client';
import { useEffect, useState, Fragment } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarClock, UserPlus, FileText, Copy, Check, ExternalLink, Printer, X, Building2 } from 'lucide-react';
import BillToModal from '@/components/bill-to-modal';
import { api, auth } from '@/lib/api';
import { GlassCard, PageHeader, Button, Field, Badge, EmptyState, Modal, BentoTile } from '@/components/ui';
import { useLocale } from '@/components/locale-provider';
import type { MessageKey } from '@shared/i18n';
import Pager from '@/components/pager';
import { useDeployment } from '@/components/deployment-provider';

export default function LeasesPage() {
  const router = useRouter();
  const { t, money, date } = useLocale();
  const [ready, setReady] = useState(false);
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  // Whole-book figures for the tiles, whatever the list is filtered to.
  const [book, setBook] = useState<{ total: number; rent: number } | null>(null);
  // Arriving from the dashboard: ?expiring=90 lists leases ending in that many
  // days; ?view=awaiting opens the awaiting-signature list.
  const [expiring, setExpiring] = useState<number | null>(null);
  const [showAwaiting, setShowAwaiting] = useState(false);
  const [awaiting, setAwaiting] = useState<any[] | null>(null);
  const { capabilities } = useDeployment();
  const [offset, setOffset] = useState(0);
  const PAGE = 50;
  const [editing, setEditing] = useState<string | null>(null);
  const [billFor, setBillFor] = useState<string | null>(null);
  const [pct, setPct] = useState('8');
  const [months, setMonths] = useState('12');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  // Add-tenant modal state
  const [showAdd, setShowAdd] = useState(false);
  const [units, setUnits] = useState<any[]>([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [unitId, setUnitId] = useState('');
  const [rent, setRent] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const [addErr, setAddErr] = useState('');
  const [referredBy, setReferredBy] = useState('');
  const [agentsList, setAgentsList] = useState<any[]>([]);

  const [agreements, setAgreements] = useState<Record<string, any>>({});
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (!auth.get()) { router.replace('/login'); return; }
    const q = new URLSearchParams(window.location.search);
    const days = Number(q.get('expiring'));
    if (Number.isInteger(days) && days > 0) setExpiring(days);
    if (q.get('view') === 'awaiting') setShowAwaiting(true);
    setReady(true);
  }, []);
  useEffect(() => { if (ready) load(); }, [ready, offset, expiring]);
  useEffect(() => { if (showAwaiting && awaiting === null) api.leaseAgreementsAwaiting().then(setAwaiting).catch((e) => setErr(e.message)); }, [showAwaiting]);

  /** Keep the address bar in step with the filters, so a refresh or a shared link keeps them. */
  const syncUrl = (next: { expiring?: number | null; awaiting?: boolean }) => {
    const q = new URLSearchParams(window.location.search);
    const e = next.expiring !== undefined ? next.expiring : expiring;
    const a = next.awaiting !== undefined ? next.awaiting : showAwaiting;
    if (e) q.set('expiring', String(e)); else q.delete('expiring');
    if (a) q.set('view', 'awaiting'); else q.delete('view');
    const s = q.toString();
    window.history.replaceState(null, '', s ? `?${s}` : window.location.pathname);
  };
  const clearExpiring = () => { setOffset(0); setExpiring(null); syncUrl({ expiring: null }); };
  const toggleAwaiting = () => { const v = !showAwaiting; setShowAwaiting(v); syncUrl({ awaiting: v }); };

  const load = async () => {
    setErr('');
    try {
      const [leases, agrs, whole] = await Promise.all([
        api.listLeasesPaged({ limit: PAGE, offset, expiringWithin: expiring ?? undefined }),
        api.leaseAgreements().catch(() => []),
        expiring ? api.listLeasesPaged({ limit: 1, offset: 0 }) : Promise.resolve(null),
      ]);
      setRows(leases.rows ?? []);
      setTotal(leases.total ?? 0);
      const all = whole ?? leases;
      setBook({ total: Number(all.total ?? 0), rent: Number(all.rentTotal ?? 0) });
      // Latest agreement per lease (list is newest-first).
      const map: Record<string, any> = {};
      for (const a of agrs as any[]) if (!map[a.leaseId]) map[a.leaseId] = a;
      setAgreements(map);
    } catch (e: any) { setErr(e.message); }
  };

  const [sendBusy, setSendBusy] = useState<string | null>(null);
  const sendLease = async (leaseId: string) => {
    setSendBusy(leaseId); setErr('');
    try { await api.sendLeaseForSigning(leaseId); await load(); } catch (e: any) { setErr(e.message); } finally { setSendBusy(null); }
  };
  const signLink = (ref: string) => (typeof window !== 'undefined' ? `${window.location.origin}/sign/${ref}` : `/sign/${ref}`);
  const copySign = async (ref: string) => {
    try { await navigator.clipboard.writeText(signLink(ref)); } catch { /* ignore */ }
    setCopied(ref); setTimeout(() => setCopied((c) => (c === ref ? null : c)), 1800);
  };

  const startRenew = (l: any) => { setEditing(l.id); setPct('8'); setMonths('12'); };
  const renew = async (id: string) => {
    setBusy(true); setErr('');
    try { await api.renewLease(id, Number(pct) || 0, Number(months) || 0); setEditing(null); await load(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  const openAdd = async () => {
    setName(''); setEmail(''); setPhone(''); setUnitId(''); setRent(''); setEnd('');
    setStart(new Date().toISOString().slice(0, 10)); setAddErr(''); setReferredBy(''); setShowAdd(true);
    try { setUnits(await api.units()); } catch { /* dropdown just stays empty */ }
    try { setAgentsList((await api.agents()).filter((a: any) => a.status === 'active')); } catch { /* optional */ }
  };
  const pickUnit = (id: string) => {
    setUnitId(id);
    const u = units.find((x) => x.id === id);
    if (u && !rent && Number(u.marketRent) > 0) setRent(String(Math.round(Number(u.marketRent))));
  };
  const submitAdd = async () => {
    setAddBusy(true); setAddErr('');
    try {
      await api.addTenant({
        name, email, phone: phone || undefined, unitId,
        rentAmount: Number(rent) || 0, startDate: start, endDate: end || undefined,
        referredByAgentId: referredBy || undefined,
      });
      setShowAdd(false); await load();
    } catch (e: any) { setAddErr(e.message); } finally { setAddBusy(false); }
  };

  if (!ready) return null;
  const projected = (r: number) => Math.round(Number(r) * (1 + (Number(pct) || 0) / 100));
  const canAdd = !!email && !!unitId && !!rent && !!start;

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <PageHeader title={t('leases.title')} subtitle={t('leases.subtitle')} />
        <Button onClick={openAdd}><UserPlus size={16} /> {t('leases.addTenant')}</Button>
      </div>
      {err && <div className="mb-4 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <BentoTile tone="purple" value={book ? String(book.total) : '—'} label={t('leases.tile.active')} />
        <BentoTile tone="teal" value={book ? money(book.rent) : '—'} label={t('leases.tile.rentRoll')} />
        <BentoTile tone="green" value={String(Object.values(agreements).filter((a: any) => a.status === 'signed').length)} label={t('leases.tile.signed')} />
        <BentoTile
          tone="amber"
          value={String(Object.values(agreements).filter((a: any) => a.status === 'sent').length)}
          label={t('leases.tile.awaiting')}
          onClick={toggleAwaiting}
          active={showAwaiting}
        />
      </div>

      {showAwaiting && (
        <GlassCard className="mb-4 !p-0 overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-5 pt-4">
            <div className="font-heading text-lg font-bold text-ink">{t('leases.awaitingList.title')}</div>
            <Button variant="ghost" onClick={toggleAwaiting} aria-label={t('common.close')}><X size={15} /></Button>
          </div>
          {awaiting === null ? (
            <p className="px-5 py-4 text-sm text-muted">{t('common.loading')}</p>
          ) : awaiting.length === 0 ? (
            <div className="p-5"><EmptyState>{t('leases.awaitingList.empty')}</EmptyState></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="dtable w-full">
                <thead><tr>
                  <th className="px-5 py-3">{t('leases.th.unit')}</th>
                  <th className="px-5 py-3">{t('leases.awaitingList.tenant')}</th>
                  <th className="px-5 py-3">{t('leases.awaitingList.sent')}</th>
                  <th className="px-5 py-3"></th>
                </tr></thead>
                <tbody>
                  {awaiting.map((a) => (
                    <tr key={a.id}>
                      <td className="px-5 py-3 font-medium">{a.unit}</td>
                      <td className="px-5 py-3"><div>{a.tenantName || '—'}</div><div className="text-xs text-muted">{a.tenantEmail}</div></td>
                      <td className="px-5 py-3 text-muted">{date(a.sentAt)}</td>
                      <td className="px-5 py-3">
                        {capabilities.eSignature ? (
                          <div className="flex items-center gap-1">
                            <Button variant="ghost" onClick={() => copySign(a.ref)} title={t('leases.copySigningLink')}>
                              {copied === a.ref ? <Check size={13} /> : <Copy size={13} />} {t('leases.copySigningLink')}
                            </Button>
                            <a href={signLink(a.ref)} target="_blank" rel="noreferrer" className="grid h-7 w-7 place-items-center rounded-lg text-muted hover:bg-black/5 hover:text-brand" title={t('leases.openSigningPage')}><ExternalLink size={14} /></a>
                          </div>
                        ) : (
                          <a href={`/leases/print/${encodeURIComponent(a.ref)}`}><Button variant="ghost"><Printer size={14} /> {t('leasePrint.title')}</Button></a>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </GlassCard>
      )}

      {expiring && (
        <div className="mb-3 flex items-center gap-2">
          <span className="chip gap-1.5">
            {t('leases.filter.expiring', { days: expiring })}
            <button type="button" onClick={clearExpiring} aria-label={t('leases.filter.clear')} className="opacity-70 hover:opacity-100"><X size={13} /></button>
          </span>
        </div>
      )}

      <GlassCard className="!p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="dtable w-full">
            <thead><tr>
              <th className="px-5 py-3">{t('leases.th.unit')}</th><th className="num px-5 py-3">{t('leases.th.rent')}</th><th className="px-5 py-3">{t('leases.th.type')}</th><th className="px-5 py-3">{t('leases.th.start')}</th><th className="px-5 py-3">{t('leases.th.end')}</th><th className="px-5 py-3">{t('leases.th.status')}</th><th className="px-5 py-3">{t('leases.th.agreement')}</th><th className="px-5 py-3"></th>
            </tr></thead>
            <tbody>
              {rows.map((l) => (
                <Fragment key={l.id}>
                  <tr className="hover:bg-black/[0.02]">
                    <td className="px-5 py-3 font-medium">{l.unit}</td>
                    <td className="num px-5 py-3">{money(l.rent_amount)}</td>
                    <td className="px-5 py-3 text-muted">{t(`leases.type.${l.type}` as MessageKey)}</td>
                    {/* Dates were printed as the API's raw ISO strings; they
                        now format per locale. */}
                    <td className="px-5 py-3 text-muted">{date(l.start_date)}</td>
                    <td className="px-5 py-3 text-muted">{l.end_date ? date(l.end_date) : t('common.none')}</td>
                    <td className="px-5 py-3"><Badge tone="success">{t(`leases.status.${l.status}` as MessageKey)}</Badge></td>
                    <td className="px-5 py-3">
                      {(() => {
                        const a = agreements[l.id];
                        if (!a) return (
                          <Button variant="ghost" onClick={() => sendLease(l.id)} loading={sendBusy === l.id}><FileText size={14} /> {t('leases.sendLease')}</Button>
                        );
                        if (a.status === 'signed') return (
                          <div className="flex items-center gap-2">
                            <Badge tone="success">{t('leases.signed')}</Badge>
                            <a href={a.fileUrl} target="_blank" rel="noreferrer" className="grid h-7 w-7 place-items-center rounded-lg text-muted hover:bg-black/5 hover:text-brand" title={t('leases.viewSigned')}><FileText size={14} /></a>
                          </div>
                        );
                        return (
                          <div className="flex items-center gap-1">
                            <Badge tone="brand">{t('leases.awaitingSignature')}</Badge>
                            <Button variant="ghost" onClick={() => copySign(a.ref)} title={t('leases.copySigningLink')}>
                              {copied === a.ref ? <Check size={13} /> : <Copy size={13} />}
                            </Button>
                            <a href={signLink(a.ref)} target="_blank" rel="noreferrer" className="grid h-7 w-7 place-items-center rounded-lg text-muted hover:bg-black/5 hover:text-brand" title={t('leases.openSigningPage')}><ExternalLink size={14} /></a>
                          </div>
                        );
                      })()}
                    </td>
                    <td className="px-5 py-3"><div className="flex gap-2">
                      <Button variant="ghost" onClick={() => startRenew(l)}><CalendarClock size={15} /> {t('leases.renew')}</Button>
                      <Button variant="ghost" onClick={() => setBillFor(l.id)} title={t('billTo.title')}><Building2 size={15} /> {t('billTo.short')}</Button>
                      <a href={`/leases/statement/${l.id}`}><Button variant="ghost"><FileText size={15} /> {t('statement.short')}</Button></a>
                    </div></td>
                  </tr>
                  {editing === l.id && (
                    <tr className="bg-black/[0.03]">
                      <td colSpan={8} className="px-5 py-4">
                        <div className="flex flex-wrap items-end gap-3">
                          <div className="w-32"><Field label={t('leases.escalationPct')}><input className="input" value={pct} onChange={(e) => setPct(e.target.value)} /></Field></div>
                          <div className="w-32"><Field label={t('leases.extendMonths')}><input className="input" value={months} onChange={(e) => setMonths(e.target.value)} /></Field></div>
                          <div className="text-sm text-muted">{t('leases.newRent')}: <span className="font-semibold text-ink">{money(projected(l.rent_amount))}</span></div>
                          <Button onClick={() => renew(l.id)} loading={busy}>{t('leases.applyRenewal')}</Button>
                          <Button variant="ghost" onClick={() => setEditing(null)}>{t('common.cancel')}</Button>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
              {rows.length === 0 && <tr><td colSpan={8}><EmptyState>{expiring ? t('leases.filter.none', { days: expiring }) : t('leases.empty')}</EmptyState></td></tr>}
            </tbody>
          </table>
        </div>
        <Pager total={total} limit={PAGE} offset={offset} onChange={setOffset} noun={t('leases.pagerNoun')} />
      </GlassCard>

      <BillToModal leaseId={billFor} onClose={() => setBillFor(null)} />
      <Modal open={showAdd} onClose={() => setShowAdd(false)} title={t('leases.addModalTitle')}
        footer={<>
          <Button variant="ghost" onClick={() => setShowAdd(false)} disabled={addBusy}>{t('common.cancel')}</Button>
          <Button onClick={submitAdd} loading={addBusy} disabled={!canAdd}>{t('leases.addAndCreate')}</Button>
        </>}>
        {addErr && <div className="mb-3 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{addErr}</div>}
        <p className="mb-4 text-sm text-muted">{t('leases.addBlurb')}</p>
        <div className="fields">
          <Field label={t('leases.field.fullName')} required wide><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('leases.field.fullNamePlaceholder')} /></Field>
          <Field label={t('leases.field.email')} required><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t('leases.field.emailPlaceholder')} /></Field>
          <Field label={t('leases.field.phone')}><input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={t('leases.field.phonePlaceholder')} /></Field>
          <Field label={t('leases.field.unit')} required wide>
            <select className="input" value={unitId} onChange={(e) => pickUnit(e.target.value)}>
              <option value="">{t('leases.field.unitPlaceholder')}</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>{u.label}{u.status && u.status !== 'vacant' ? ` — ${u.status}` : ''}</option>
              ))}
            </select>
          </Field>
          <Field label={t('leases.field.rent')} required><input className="input" inputMode="numeric" value={rent} onChange={(e) => setRent(e.target.value)} placeholder={t('leases.field.rentPlaceholder')} /></Field>
          <Field label={t('leases.field.startDate')} required><input className="input" type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
          <Field label={t('leases.field.endDate')}><input className="input" type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
          {agentsList.length > 0 && (
            <Field label={t('leases.field.referredBy')} wide>
              <select className="input" value={referredBy} onChange={(e) => setReferredBy(e.target.value)}>
                <option value="">{t('leases.referredNone')}</option>
                {agentsList.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Field>
          )}
        </div>
      </Modal>
    </div>
  );
}
