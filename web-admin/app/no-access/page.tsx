'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, auth, device, homeForRole, rolesFromToken } from '@/lib/api';
import { useBrand } from '@/components/brand-provider';
import { Button } from '@/components/ui';
import { useLocale } from '@/components/locale-provider';

/**
 * Shown after a successful sign-in when the account has no agency membership
 * (empty roles / no vendor context). Prevents the raw "Forbidden resource" /
 * "Failed to fetch" errors a role-less user would otherwise hit on the dashboard.
 */
export default function NoAccessPage() {
  const router = useRouter();
  const b = useBrand();
  const { t } = useLocale();

  const signOut = async () => {
    await api.logout().catch(() => {});
    auth.clear();
    // The remembered device must go too. Without this, /login's silent re-auth
    // exchanges the device token for a fresh session and sends the person
    // straight back here — "try another address" never reaches the OTP form.
    device.clear();
    router.replace('/login');
  };

  /**
   * Check again. A session issued while the account had no active role — for
   * instance mid-reseed, before the agency's memberships were rebuilt — would
   * otherwise strand the person here even once their access exists. A
   * remembered device re-reads memberships without a code; with none, the only
   * honest re-check is signing in again.
   */
  const [checking, setChecking] = useState(false);
  const tryAgain = async (silent = false) => {
    setChecking(true);
    const r = await api.deviceLogin();
    if (r?.accessToken) {
      auth.set(r.accessToken);
      if (rolesFromToken().length) { router.replace(homeForRole()); return; }
    }
    setChecking(false);
    if (!silent && !device.get()) await signOut();
  };
  useEffect(() => { void tryAgain(true); }, []);

  return (
    <div className="grid min-h-screen place-items-center p-4">
      <div className="cta-card w-full max-w-md rounded-3xl p-8 text-center animate-fade-up">
        <div className="mx-auto mb-5 grid h-14 w-14 place-items-center rounded-2xl bg-tint text-brand">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3 4 6v5c0 4.5 3 7.6 8 9 5-1.4 8-4.5 8-9V6z" />
            <path d="M12 8v4M12 15.5h.01" />
          </svg>
        </div>

        <h1 className="font-heading text-2xl font-bold text-ink">{t('noAccess.title')}</h1>
        <p className="mx-auto mt-3 max-w-sm text-[15px] leading-relaxed text-muted">
          {t('noAccess.body', { brand: b.name })}
        </p>

        {b.contact?.email && (
          <a href={`mailto:${b.contact.email}?subject=Account%20access`} className="mt-4 inline-block text-sm font-medium text-brand hover:underline">
            {t('noAccess.contact', { brand: b.name })}
          </a>
        )}

        <div className="mt-7">
          <Button onClick={() => void tryAgain()} loading={checking} className="mb-2 w-full">{t('noAccess.retry')}</Button>
          <Button variant="ghost" onClick={signOut} className="w-full">{t('noAccess.signOut')}</Button>
        </div>
      </div>
    </div>
  );
}
