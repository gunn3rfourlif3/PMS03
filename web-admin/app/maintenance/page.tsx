'use client';

/**
 * Maintenance: the jobs still to be done — open or assigned — most urgent
 * first, then oldest. The dashboard's "Open jobs" figure counts exactly these,
 * so the number and the list agree. Tenants report jobs from their app; this
 * is where the agency sees them.
 */
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, auth } from '@/lib/api';
import { GlassCard, PageHeader, Badge, EmptyState, BentoTile } from '@/components/ui';
import { useLocale } from '@/components/locale-provider';
import type { MessageKey } from '@shared/i18n';

interface Job { id: string; category: string; priority: string; description: string; status: string; reportedAt: string; unit: string; propertyName: string | null }

const TONE: Record<string, 'danger' | 'brand' | 'muted'> = { urgent: 'danger', high: 'danger', medium: 'brand', low: 'muted' };

export default function MaintenancePage() {
  const router = useRouter();
  const { t, date } = useLocale();
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!auth.get()) { router.replace('/login'); return; }
    api.openTickets().then(setJobs).catch((e) => { setErr(e.message); setJobs([]); });
  }, []);

  /** A stored code in the reader's language, or the code itself. */
  const label = (key: string, code: string) => { const r = t(key as MessageKey); return r === key ? code : r; };
  const daysOpen = (iso: string) => Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86400000));
  const urgent = (jobs ?? []).filter((j) => j.priority === 'urgent' || j.priority === 'high').length;
  const oldest = (jobs ?? []).reduce((m, j) => Math.max(m, daysOpen(j.reportedAt)), 0);

  return (
    <div>
      <PageHeader title={t('maintenance.title')} subtitle={t('maintenance.subtitle')} />
      {err && <div className="mb-4 rounded-xl bg-dangerbg px-3 py-2 text-sm text-danger">{err}</div>}

      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <BentoTile tone="purple" value={jobs ? String(jobs.length) : '—'} label={t('maintenance.tile.open')} />
        <BentoTile tone="coral" value={jobs ? String(urgent) : '—'} label={t('maintenance.tile.urgent')} />
        <BentoTile tone="amber" value={jobs ? t('maintenance.days', { days: oldest }) : '—'} label={t('maintenance.tile.oldest')} />
      </div>

      <GlassCard className="!p-0 overflow-hidden">
        {jobs === null ? (
          <p className="px-5 py-4 text-sm text-muted">{t('common.loading')}</p>
        ) : jobs.length === 0 ? (
          <div className="p-5"><EmptyState>{t('maintenance.empty')}</EmptyState></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="dtable w-full">
              <thead><tr>
                <th className="px-5 py-3">{t('maintenance.th.unit')}</th>
                <th className="px-5 py-3">{t('maintenance.th.job')}</th>
                <th className="px-5 py-3">{t('maintenance.th.priority')}</th>
                <th className="px-5 py-3">{t('maintenance.th.status')}</th>
                <th className="px-5 py-3">{t('maintenance.th.reported')}</th>
              </tr></thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id}>
                    <td className="px-5 py-3 font-medium">{j.unit}</td>
                    <td className="px-5 py-3">
                      <div className="text-xs font-semibold uppercase tracking-wide text-muted">{label(`maintenance.category.${j.category}`, j.category)}</div>
                      <div className="mt-0.5 max-w-md text-ink">{j.description}</div>
                    </td>
                    <td className="px-5 py-3"><Badge tone={TONE[j.priority] ?? 'muted'}>{label(`maintenance.priority.${j.priority}`, j.priority)}</Badge></td>
                    <td className="px-5 py-3 text-muted">{label(`maintenance.status.${j.status}`, j.status)}</td>
                    <td className="px-5 py-3 text-muted">{date(j.reportedAt)}<div className="text-xs">{t('maintenance.daysAgo', { days: daysOpen(j.reportedAt) })}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>
    </div>
  );
}
