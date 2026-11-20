'use client';

/**
 * Users: the agency owner adds and removes back-office staff and chooses, per
 * person, which areas they may use. The owner is the admin and is not counted
 * against the agency's user limit. Every change is enforced by the API on the
 * person's next request; this page is only where the owner makes it.
 */
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { UserPlus, Trash2, ShieldCheck } from 'lucide-react';
import { api, auth } from '@/lib/api';
import { GlassCard, PageHeader, Button, Field, Badge, EmptyState, Modal } from '@/components/ui';
import { useLocale } from '@/components/locale-provider';
import { useStaffAccess, type Area } from '@/components/staff-access';
import type { MessageKey } from '@shared/i18n';

interface Member { membershipId: string; name: string | null; email: string | null; permissions: Area[] }
interface Staff { limit: number; used: number; areas: Area[]; owners: { name: string | null; email: string | null }[]; members: Member[] }

/** What a new user starts with: the day-to-day work, not money out or settings. */
const STARTER: Area[] = ['leases', 'properties', 'payments', 'utilities', 'reports'];

export default function UsersPage() {
  const router = useRouter();
  const { t } = useLocale();
  const access = useStaffAccess();
  const [data, setData] = useState<Staff | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [perms, setPerms] = useState<Area[]>(STARTER);
  const [busy, setBusy] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);

  const load = () => api.staffList().then(setData).catch((e) => setErr(e.message));
  useEffect(() => {
    if (!auth.get()) { router.replace('/login'); return; }
    void load();
  }, []);

  const areaName = (a: Area) => t(`users.area.${a}` as MessageKey);
  const full = !!data && data.used >= data.limit;

  const add = async () => {
    setBusy('add'); setErr(''); setMsg('');
    try {
      await api.staffAdd({ name: name.trim(), email: email.trim(), permissions: perms });
      setMsg(t('users.added', { name: name.trim() }));
      setName(''); setEmail(''); setPerms(STARTER);
      await load();
    } catch (e: any) { setErr(e.message); } finally { setBusy(null); }
  };

  const toggle = async (m: Member, area: Area) => {
    const next = m.permissions.includes(area) ? m.permissions.filter((x) => x !== area) : [...m.permissions, area];
    setBusy(m.membershipId + area); setErr('');
    // Optimistic: the switch moves at once; a refusal puts it back.
    setData((d) => d && { ...d, members: d.members.map((x) => (x.membershipId === m.membershipId ? { ...x, permissions: next } : x)) });
    try { await api.staffSetPermissions(m.membershipId, next); }
    catch (e: any) { setErr(e.message); await load(); }
    finally { setBusy(null); }
  };

  const remove = async () => {
    if (!removing) return;
    setBusy('remove'); setErr('');
    try { await api.staffRemove(removing.membershipId); setMsg(t('users.removed', { name: removing.name || removing.email || '' })); setRemoving(null); await load(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(null); }
  };

  if (access.ready && !access.isOwner) {
    return <EmptyState>{t('users.ownerOnly')}</EmptyState>;
  }

  return (
    <div>
      <PageHeader title={t('users.title')} subtitle={t('users.subtitle')} />
      {err && <div className="mb-4 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}
      {msg && <div className="mb-4 rounded-xl px-3 py-2 text-sm text-brand" style={{ background: 'color-mix(in srgb, var(--brand) 12%, transparent)' }}>{msg}</div>}

      {data && (
        <>
          <GlassCard className="mb-4">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div>
                <div className="tabular text-[30px] font-bold leading-none text-ink">{t('users.usedOf', { used: data.used, limit: data.limit })}</div>
                <p className="mt-2 text-sm text-muted">{t('users.limitNote')}</p>
              </div>
              <div className="text-sm text-muted">
                {data.owners.map((o) => (
                  <div key={o.email ?? ''} className="flex items-center gap-1.5"><ShieldCheck size={15} className="text-brand" /> {t('users.ownerLine', { name: o.name || o.email || '' })}</div>
                ))}
              </div>
            </div>
          </GlassCard>

          <GlassCard className="mb-4">
            <div className="mb-3 flex items-center gap-2 font-heading text-lg font-bold"><UserPlus size={18} /> {t('users.add')}</div>
            {full ? (
              <p className="text-sm text-muted">{t('users.full', { limit: data.limit })}</p>
            ) : (
              <>
                <div className="fields">
                  <div><Field label={t('users.field.name')} required><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field></div>
                  <div><Field label={t('users.field.email')} required><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@agency.co.za" /></Field></div>
                </div>
                <p className="mb-2 mt-4 text-sm font-semibold text-ink">{t('users.canUse')}</p>
                <div className="flex flex-wrap gap-2">
                  {data.areas.map((a) => (
                    <label key={a} className="chip cursor-pointer gap-1.5">
                      <input type="checkbox" checked={perms.includes(a)} onChange={() => setPerms((p) => (p.includes(a) ? p.filter((x) => x !== a) : [...p, a]))} />
                      {areaName(a)}
                    </label>
                  ))}
                </div>
                <p className="mt-3 text-xs text-muted">{t('users.signInNote')}</p>
                <div className="mt-4"><Button onClick={add} loading={busy === 'add'} disabled={!name.trim() || !email.trim()}><UserPlus size={16} /> {t('users.addButton')}</Button></div>
              </>
            )}
          </GlassCard>

          <GlassCard className="!p-0 overflow-hidden">
            {data.members.length === 0 ? (
              <div className="p-5"><EmptyState>{t('users.empty')}</EmptyState></div>
            ) : (
              <div className="overflow-x-auto">
                <table className="dtable w-full">
                  <thead><tr>
                    <th className="px-5 py-3">{t('users.th.user')}</th>
                    {data.areas.map((a) => <th key={a} className="px-2 py-3 text-center">{areaName(a)}</th>)}
                    <th className="px-5 py-3"></th>
                  </tr></thead>
                  <tbody>
                    {data.members.map((m) => (
                      <tr key={m.membershipId}>
                        <td className="px-5 py-3">
                          <div className="font-medium text-ink">{m.name || m.email}</div>
                          <div className="text-xs text-muted">{m.email}</div>
                        </td>
                        {data.areas.map((a) => (
                          <td key={a} className="px-2 py-3 text-center">
                            <input
                              type="checkbox"
                              aria-label={`${m.name || m.email}: ${areaName(a)}`}
                              checked={m.permissions.includes(a)}
                              disabled={busy === m.membershipId + a}
                              onChange={() => void toggle(m, a)}
                            />
                          </td>
                        ))}
                        <td className="px-5 py-3 text-right">
                          <Button variant="ghost" onClick={() => setRemoving(m)}><Trash2 size={15} /> {t('users.remove')}</Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </GlassCard>
          <p className="mt-3 text-xs text-muted"><Badge tone="muted">{t('users.ownerBadge')}</Badge> {t('users.ownerAll')}</p>
        </>
      )}

      <Modal
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={t('users.removeTitle', { name: removing?.name || removing?.email || '' })}
        size="sm"
        footer={<>
          <Button variant="ghost" onClick={() => setRemoving(null)}>{t('common.cancel')}</Button>
          <Button onClick={() => void remove()} loading={busy === 'remove'}><Trash2 size={15} /> {t('users.remove')}</Button>
        </>}
      >
        <p className="text-sm text-muted">{t('users.removeBody')}</p>
      </Modal>
    </div>
  );
}
