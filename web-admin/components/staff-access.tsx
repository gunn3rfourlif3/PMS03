'use client';

/**
 * What the signed-in staff member may use, loaded once per session from
 * /staff/me. Drives the menu and per-page controls (the dashboard's Run
 * billing). The API enforces the same rules on every request; this only keeps
 * the interface from offering what would be refused.
 *
 * Until it loads, everything is allowed: hiding the whole menu for a moment on
 * every page load would be worse than showing an item a manager then cannot
 * open (they get the API's refusal, which says who to ask).
 */
import React, { createContext, useContext, useEffect, useState } from 'react';
import { api, auth, rolesFromToken } from '@/lib/api';

export type Area = 'leases' | 'properties' | 'payments' | 'owners' | 'billing' | 'reports' | 'utilities' | 'settings';

interface StaffAccess {
  ready: boolean;
  isOwner: boolean;
  /** For the dashboard greeting; null until loaded or when the account has no name. */
  firstName: string | null;
  can: (area: Area) => boolean;
}

const Ctx = createContext<StaffAccess>({ ready: false, isOwner: false, firstName: null, can: () => true });
export const useStaffAccess = () => useContext(Ctx);

export function StaffAccessProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  const [state, setState] = useState<{ isOwner: boolean; permissions: Area[]; firstName?: string | null } | null>(null);
  useEffect(() => {
    if (!enabled || !auth.get()) return;
    api.staffMe().then(setState).catch(() => setState(null));
  }, [enabled]);
  const isOwner = state ? state.isOwner : rolesFromToken().includes('vendor_owner');
  const value: StaffAccess = {
    ready: !!state,
    isOwner,
    firstName: state?.firstName ?? null,
    can: (area) => (state ? state.isOwner || state.permissions.includes(area) : true),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The area each staff menu entry belongs to; entries absent here are open to all staff. */
export const NAV_AREA: Record<string, Area> = {
  '/properties': 'properties',
  '/maintenance': 'properties',
  '/leases': 'leases',
  '/lease-parsing': 'leases',
  '/listings': 'leases',
  '/applications': 'leases',
  '/documents': 'leases',
  '/agents': 'leases',
  '/payments': 'payments',
  '/invoices': 'billing',
  '/quotes': 'billing',
  '/receipts': 'billing',
  '/statements': 'payments',
  '/owners': 'owners',
  '/providers': 'properties',
  '/inspections': 'properties',
  '/reports': 'reports',
  '/utilities': 'utilities',
  '/api-keys': 'settings',
  '/billing': 'settings',
  '/settings': 'settings',
};
