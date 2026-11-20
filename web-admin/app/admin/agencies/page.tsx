'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, auth } from '@/lib/api';
import { Plus } from 'lucide-react';
import { GlassCard, Button, Badge, PageHeader, EmptyState } from '@/components/ui';
import NewAgencyForm from '@/components/new-agency-form';

type Agency = { vendorId: string; name: string; slug: string; status: string };
type Event = { id: string; adminEmail: string; agency: string; reason?: string; startedAt: string; endedAt?: string };

export default function AdminAgenciesPage() {
  const [agencies, setAgencies] = useState<Agency[] | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState('');

  const load = () => {
    api.listAgencies().then(setAgencies).catch((e) => { setErr(e.message); setAgencies([]); });
    api.impersonationEvents().then(setEvents).catch(() => {});
  };
  useEffect(load, []);

  const open = async (a: Agency) => {
    const reason = window.prompt(`Open ${a.name}'s back office as support?\n\nOptional reason (for the audit log):`, '');
    if (reason === null) return; // cancelled
    setBusy(a.vendorId); setErr('');
    try {
      const { accessToken } = await api.impersonate(a.vendorId, reason || undefined);
      auth.set(accessToken);
      window.location.href = '/'; // into the agency's dashboard (Locare-branded)
    } catch (e: any) { setErr(e.message); setBusy(''); }
  };

  const fmt = (s?: string) => (s ? new Date(s).toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

  return (
    <div>
      <PageHeader title="Agencies" subtitle="Every agency on the platform. Open one's back office to provide support." />

      {!creating && (
        <div className="mb-4">
          <Button onClick={() => { setCreating(true); setCreated(''); }}>
            <Plus size={14} /> New agency
          </Button>
        </div>
      )}

      {creating && (
        <NewAgencyForm
          onCancel={() => setCreating(false)}
          onCreated={(r) => {
            setCreating(false);
            setCreated(`${r.agencyName} created — ${r.onboardingItems} onboarding items seeded.`);
            load();
          }}
        />
      )}

      {created && (
        <div className="mb-4 rounded-xl px-3 py-2 text-sm text-success"
          style={{ background: 'color-mix(in srgb, var(--success) 12%, transparent)' }}>
          {created}
        </div>
      )}

      {err && <div className="mb-4 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}

      {agencies === null ? (
        <p className="text-muted">Loading…</p>
      ) : agencies.length === 0 ? (
        <EmptyState>No agencies yet.</EmptyState>
      ) : (
        <div className="grid gap-3">
          {agencies.map((a) => (
            <GlassCard key={a.vendorId} className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-heading text-lg font-bold text-ink">{a.name}</div>
                <div className="text-sm text-muted">{a.slug}</div>
              </div>
              <div className="flex items-center gap-3">
                <UserLimit vendorId={a.vendorId} />
                <Badge tone={a.status === 'active' ? 'success' : 'muted'}>{a.status}</Badge>
                <Link href={`/admin/onboarding/${a.vendorId}`} className="text-sm text-muted underline-offset-2 hover:underline">
                  Onboarding
                </Link>
                <Link href={`/admin/imports/${a.vendorId}`} className="text-sm text-muted underline-offset-2 hover:underline">
                  Import data
                </Link>
                <Button variant="ghost" onClick={() => open(a)} loading={busy === a.vendorId} disabled={a.status !== 'active'}>
                  Open back office →
                </Button>
              </div>
            </GlassCard>
          ))}
        </div>
      )}

      <h2 className="mb-3 mt-10 font-heading text-lg font-bold text-ink">Recent support sessions</h2>
      {events.length === 0 ? (
        <EmptyState>No impersonation sessions recorded yet.</EmptyState>
      ) : (
        <GlassCard className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                <th className="px-4 py-3">Admin</th>
                <th className="px-4 py-3">Agency</th>
                <th className="px-4 py-3">Reason</th>
                <th className="px-4 py-3">Started</th>
                <th className="px-4 py-3">Ended</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id} className="border-b border-line/60">
                  <td className="px-4 py-3">{e.adminEmail}</td>
                  <td className="px-4 py-3">{e.agency}</td>
                  <td className="px-4 py-3 text-muted">{e.reason || '—'}</td>
                  <td className="px-4 py-3">{fmt(e.startedAt)}</td>
                  <td className="px-4 py-3">{e.endedAt ? fmt(e.endedAt) : <Badge tone="brand">active</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </GlassCard>
      )}
    </div>
  );
}

/**
 * An agency's user limit: staff its owner may add, the owner not counted.
 * Blank = the deployment default. Platform admin only (the API enforces it).
 */
function UserLimit({ vendorId }: { vendorId: string }) {
  const [d, setD] = useState<{ limit: number; used: number; isDefault: boolean; defaultLimit: number } | null>(null);
  const [val, setVal] = useState('');
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    api.adminStaffLimit(vendorId).then((r) => { setD(r); setVal(r.isDefault ? '' : String(r.limit)); }).catch(() => {});
  }, [vendorId]);
  if (!d) return null;
  const save = async () => {
    setSaving(true); setNote('');
    try {
      const r = await api.setAdminStaffLimit(vendorId, val.trim() === '' ? null : Number(val));
      setD(r); setVal(r.isDefault ? '' : String(r.limit)); setNote('Saved');
    } catch (e: any) { setNote(e.message); } finally { setSaving(false); }
  };
  return (
    <div className="flex items-center gap-2 text-sm text-muted" title="Staff users the owner may add (owner not counted). Blank = default.">
      <span>Users {d.used} of</span>
      <input className="input !w-16 !py-1 text-center" inputMode="numeric" value={val} placeholder={String(d.defaultLimit)} onChange={(e) => setVal(e.target.value.replace(/[^\d]/g, ''))} />
      <Button variant="ghost" onClick={save} loading={saving}>Save</Button>
      {note && <span className="text-xs">{note}</span>}
    </div>
  );
}
