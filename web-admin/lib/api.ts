'use client';

const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? 'http://localhost:3000/api';
const KEY = 'pms_admin_token';
const DEVICE_KEY = 'pms_admin_device';

export const auth = {
  get: () => (typeof window === 'undefined' ? null : window.localStorage.getItem(KEY)),
  set: (t: string) => window.localStorage.setItem(KEY, t),
  clear: () => window.localStorage.removeItem(KEY),
};

/** The "remember this device" token (survives sign-out only if kept). */
export const device = {
  get: () => (typeof window === 'undefined' ? null : window.localStorage.getItem(DEVICE_KEY)),
  set: (t: string) => window.localStorage.setItem(DEVICE_KEY, t),
  clear: () => (typeof window === 'undefined' ? undefined : window.localStorage.removeItem(DEVICE_KEY)),
};

/** Decode the roles claim from the stored JWT (no verification — display only). */
export function rolesFromToken(): string[] {
  const t = auth.get();
  if (!t) return [];
  try {
    const payload = JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return Array.isArray(payload.roles) ? payload.roles : [];
  } catch { return []; }
}
export const isOwner = () => rolesFromToken().includes('owner');
export const isPartner = () => rolesFromToken().includes('partner');
export const isPlatformAdmin = () => rolesFromToken().includes('platform_admin');

/** The impersonation actor from the stored JWT, or null when not impersonating. */
export function actorFromToken(): { email: string; agency: string } | null {
  const t = auth.get();
  if (!t) return null;
  try {
    const p = JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return p.act ? { email: p.act.email as string, agency: p.act.agency as string } : null;
  } catch { return null; }
}
/** Where a login lands, by role. */
export const homeForRole = () =>
  isPlatformAdmin() ? '/admin/partners'
    : isPartner() ? '/partner'
    : isOwner() ? '/portal'
    : rolesFromToken().length ? '/'
    : '/no-access';

/** SSE stream URL for live message updates (token in query — EventSource can't set headers). */
export const messageStreamUrl = () => `${API_BASE}/messages/stream?token=${encodeURIComponent(auth.get() ?? '')}`;

/** An authenticated request came back 401 → the session is gone; boot to login. */
function handleUnauthorized(status: number, hadToken: boolean) {
  if (status !== 401 || !hadToken) return false;
  auth.clear();
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
    window.location.href = '/login';
  }
  return true;
}

async function req(path: string, opts: RequestInit = {}): Promise<any> {
  const token = auth.get();
  const res = await fetch(`${API_BASE}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.headers || {}),
    },
  });
  if (handleUnauthorized(res.status, !!token)) throw new Error('Your session has expired. Please sign in again.');
  if (!res.ok) {
    const body = await res.json().catch(() => ({ message: res.statusText }));
    const msg = Array.isArray(body.message) ? body.message.join(', ') : body.message;
    const err = new Error(msg || `Request failed (${res.status})`);
    // Carry a machine-readable code when the API sends one, so callers can
    // branch on the condition instead of matching the message text.
    if (body?.code) (err as any).code = body.code;
    throw err;
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/** Multipart upload (no JSON Content-Type — the browser sets the boundary). */
async function reqForm(path: string, form: FormData): Promise<any> {
  const token = auth.get();
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: form,
  });
  if (handleUnauthorized(res.status, !!token)) throw new Error('Your session has expired. Please sign in again.');
  if (!res.ok) {
    const body = await res.json().catch(() => ({ message: res.statusText }));
    const msg = Array.isArray(body.message) ? body.message.join(', ') : body.message;
    throw new Error(msg || `Upload failed (${res.status})`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

function fileForm(file: File): FormData { const f = new FormData(); f.append('file', file); return f; }

/**
 * Download an authenticated file. A plain <a href> cannot carry the bearer
 * token, so fetch it, then hand the browser a blob under the filename the
 * server chose.
 */
export async function downloadAuthed(path: string, fallbackName: string): Promise<void> {
  const token = auth.get();
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  if (handleUnauthorized(res.status, !!token)) throw new Error('Your session has expired. Please sign in again.');
  if (!res.ok) {
    const body = await res.json().catch(() => ({ message: res.statusText }));
    throw new Error(body.message || `Download failed (${res.status})`);
  }
  const disposition = res.headers.get('Content-Disposition') ?? '';
  const named = /filename="([^"]+)"/.exec(disposition)?.[1];
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = named || fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke on the next tick: revoking synchronously can beat the download.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** An authenticated GET returning text (an invoice's HTML for the print view). */
export async function fetchAuthedText(path: string): Promise<string> {
  const token = auth.get();
  const res = await fetch(`${API_BASE}${path}`, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  if (handleUnauthorized(res.status, !!token)) throw new Error('Your session has expired. Please sign in again.');
  if (!res.ok) {
    const body = await res.json().catch(() => ({ message: res.statusText }));
    throw new Error(body.message || `Request failed (${res.status})`);
  }
  return res.text();
}

/** Derive the thumbnail URL for a stored image (server writes <id>_thumb.<ext>). */
export function thumbUrl(url: string): string {
  return url ? url.replace(/\.([a-zA-Z0-9]+)(\?.*)?$/, '_thumb.$1$2') : url;
}

export const api = {
  // Media / photos
  uploadMedia: (file: File): Promise<{ key: string; url: string }> => reqForm('/media', fileForm(file)),
  addListingPhoto: (id: string, file: File): Promise<string[]> => reqForm(`/listings/${id}/media`, fileForm(file)),
  removeListingPhoto: (id: string, url: string): Promise<string[]> =>
    req(`/listings/${id}/media`, { method: 'DELETE', body: JSON.stringify({ url }) }),

  /**
   * Resend the lease signing link to its own tenant. Public and unauthenticated:
   * a tenant with an unsigned lease cannot get a session to ask any other way.
   * Always resolves, and never reports whether the destination was known.
   */
  resendSigningLink: (destination: string) =>
    req('/lease-agreements/resend-signing-link', { method: 'POST', body: JSON.stringify({ destination }) }),
  requestOtp: (destination: string) =>
    req('/auth/otp/request', { method: 'POST', body: JSON.stringify({ destination }) }),
  verifyOtp: async (destination: string, code: string, remember?: boolean) => {
    const r = await req('/auth/otp/verify', { method: 'POST', body: JSON.stringify({ destination, code, remember }) });
    if (r?.deviceToken) device.set(r.deviceToken);
    return r as { accessToken: string; idleMinutes: number };
  },
  /** Silent re-auth from a remembered device — returns null if there's no/expired token. */
  deviceLogin: async (): Promise<{ accessToken: string } | null> => {
    const dt = device.get();
    if (!dt) return null;
    try {
      const r = await req('/auth/device/login', { method: 'POST', body: JSON.stringify({ deviceToken: dt }) });
      if (r?.deviceToken) device.set(r.deviceToken); // rotated
      return r;
    } catch { device.clear(); return null; }
  },
  googleEnabled: (): Promise<{ enabled: boolean }> => req('/auth/google/enabled'),
  googleStartUrl: (origin: string) => `${API_BASE}/auth/google/start?origin=${encodeURIComponent(origin)}`,
  exchangeGoogleCode: (otc: string): Promise<{ accessToken: string; idleMinutes: number }> =>
    req('/auth/google/exchange', { method: 'POST', body: JSON.stringify({ otc }) }),
  refreshSession: (): Promise<{ accessToken: string; idleMinutes: number }> =>
    req('/auth/refresh', { method: 'POST' }),
  logout: (): Promise<{ ok: true }> => {
    const dt = device.get();
    device.clear();
    return req('/auth/logout', { method: 'POST', body: JSON.stringify({ deviceToken: dt }) });
  },

  // Platform-admin agency impersonation
  listAgencies: (): Promise<Array<{ vendorId: string; name: string; slug: string; status: string }>> =>
    req('/admin/agencies'),
  impersonate: (vendorId: string, reason?: string): Promise<{ accessToken: string; agency: { id: string; name: string } }> =>
    req('/admin/impersonate', { method: 'POST', body: JSON.stringify({ vendorId, reason }) }),
  stopImpersonation: (): Promise<{ accessToken: string }> =>
    req('/auth/impersonate/stop', { method: 'POST' }),
  impersonationEvents: (): Promise<Array<{ id: string; adminEmail: string; agency: string; reason?: string; startedAt: string; endedAt?: string }>> =>
    req('/admin/impersonation-events'),

  // Platform-admin: agency custom domain (R-4)
  // Platform-admin: agency data import (R-5). Upload -> map -> check -> commit.
  importsList: (vendorId: string): Promise<any[]> => req(`/admin/imports/${vendorId}`),
  importUpload: (vendorId: string, entity: string, file: File): Promise<any> =>
    reqForm(`/admin/imports/${vendorId}/${entity}`, fileForm(file)),
  importChooseSheet: (vendorId: string, batchId: string, sheetName: string): Promise<any> =>
    req(`/admin/imports/${vendorId}/batch/${batchId}/sheet`, {
      method: 'POST', body: JSON.stringify({ sheetName }),
    }),
  importSetMapping: (vendorId: string, batchId: string, mapping: Record<string, string>): Promise<any> =>
    req(`/admin/imports/${vendorId}/batch/${batchId}/mapping`, {
      method: 'POST', body: JSON.stringify({ mapping }),
    }),
  importCheck: (vendorId: string, batchId: string): Promise<any> =>
    req(`/admin/imports/${vendorId}/batch/${batchId}/check`, { method: 'POST' }),
  importReport: (vendorId: string, batchId: string): Promise<any> =>
    req(`/admin/imports/${vendorId}/batch/${batchId}/report`),
  importCommit: (
    vendorId: string, batchId: string,
    body: { skipBlocked?: boolean; signedBy?: string; signedAt?: string; scheduleDigest?: string } = {},
  ): Promise<any> =>
    req(`/admin/imports/${vendorId}/batch/${batchId}/commit`, {
      method: 'POST', body: JSON.stringify(body),
    }),
  importSchedule: (vendorId: string, batchId: string): Promise<void> =>
    downloadAuthed(`/admin/imports/${vendorId}/batch/${batchId}/schedule`, 'schedule.xlsx'),
  importDiscard: (vendorId: string, batchId: string): Promise<any> =>
    req(`/admin/imports/${vendorId}/batch/${batchId}/discard`, { method: 'POST' }),
  importCatalogue: (): Promise<any> => req('/admin/imports/catalogue'),

  // Platform-admin: who can reach the back office (R-2).
  operators: (): Promise<any> => req('/admin/operators'),
  checkOperator: (email: string): Promise<any> =>
    req(`/admin/operators/check?email=${encodeURIComponent(email)}`),
  grantOperator: (input: { email: string; name?: string; note?: string; acknowledge?: boolean }): Promise<any> =>
    req('/admin/operators', { method: 'POST', body: JSON.stringify(input) }),
  revokeOperator: (id: string): Promise<any> =>
    req(`/admin/operators/${id}/revoke`, { method: 'POST' }),

  // Platform-admin: create a direct-sold agency (R-3). `previewAgency` prices
  // without writing, so the form can show the tier and MRR as the operator types.
  previewAgency: (input: any): Promise<any> =>
    req('/admin/agencies/preview', { method: 'POST', body: JSON.stringify(input) }),
  createAgency: (input: any): Promise<any> =>
    req('/admin/agencies', { method: 'POST', body: JSON.stringify(input) }),

  agencyDomain: (vendorId: string): Promise<any> => req(`/admin/agencies/${vendorId}/domain`),
  setAgencyDomain: (vendorId: string, domain: string | null): Promise<any> =>
    req(`/admin/agencies/${vendorId}/domain`, { method: 'PUT', body: JSON.stringify({ domain }) }),

  // Platform-admin changelog
  changelogList: (): Promise<any> => req('/admin/changelog'),
  changelogPreview: (ids: string[]): Promise<{ subject: string; html: string; text: string; recipientCount: number }> =>
    req('/admin/changelog/preview', { method: 'POST', body: JSON.stringify({ ids }) }),
  changelogSend: (ids: string[]): Promise<{ sent: number; recipients: number; failed: number }> =>
    req('/admin/changelog/send', { method: 'POST', body: JSON.stringify({ ids }) }),

  // Platform-admin onboarding console
  onboardingPortfolio: (): Promise<any[]> => req('/admin/onboarding'),
  onboardingDetail: (vendorId: string): Promise<any> => req(`/admin/onboarding/${vendorId}`),
  onboardingSeed: (vendorId: string): Promise<{ created: number; existing: number }> =>
    req(`/admin/onboarding/${vendorId}/seed`, { method: 'POST' }),
  onboardingUpdateItem: (
    vendorId: string,
    itemKey: string,
    patch: { status?: string; waitingOn?: string; notes?: string | null },
  ): Promise<any> =>
    req(`/admin/onboarding/${vendorId}/items/${encodeURIComponent(itemKey)}`, {
      method: 'PATCH', body: JSON.stringify(patch),
    }),

  /**
   * Per-unit portfolio state for the god's-eye view. RLS scopes it to the
   * caller's agency. `asOf` fixes the date the state is judged against.
   */
  /** Portfolio size, plus the licenced ceiling where the deployment has one. */
  licenceState: (): Promise<{ units: number; properties: number; licencedUnits: number | null }> =>
    req('/reporting/licence'),
  portfolioState: (asOf?: string) =>
    req(`/reporting/portfolio-state${asOf ? `?asOf=${encodeURIComponent(asOf)}` : ''}`),
  rentRoll: () => req('/reporting/rent-roll'),
  arrears: () => req('/reporting/arrears'),
  collection: (period: string) => req(`/reporting/collection/${period}`),
  income: (period: string) => req(`/reporting/income/${period}`),
  runBilling: (period: string, dueDate: string) =>
    req('/billing/run', { method: 'POST', body: JSON.stringify({ period, dueDate }) }),

  // Proof of payment (manual EFT) review
  listProofs: (status?: string) => req(`/proof-of-payment${status ? `?status=${status}` : ''}`),
  acceptProof: (id: string) => req(`/proof-of-payment/${id}/accept`, { method: 'POST' }),
  rejectProof: (id: string, reason?: string) =>
    req(`/proof-of-payment/${id}/reject`, { method: 'POST', body: JSON.stringify({ reason }) }),

  units: () => req('/properties/units'),
  // Paged variants. The unpaged calls above are unchanged and still feed the
  // dropdowns; tables use these.
  unitsPaged: (q?: { propertyId?: string; limit?: number; offset?: number }) => {
    const p = new URLSearchParams();
    if (q?.propertyId) p.set('propertyId', q.propertyId);
    p.set('limit', String(q?.limit ?? 50));
    p.set('offset', String(q?.offset ?? 0));
    return req(`/properties/units?${p.toString()}`);
  },
  // Sealed-mode manual payments. Both routes 403 with
  // DEPLOYMENT_PROFILE_FORBIDS_CAPABILITY anywhere a gateway is collecting.
  outstandingInvoices: (leaseId: string) => req(`/payments/leases/${leaseId}/outstanding`),
  recordPayment: (
    invoiceId: string,
    body: { amount: number; method: 'cash' | 'eft'; reference?: string; receivedOn?: string; receipt?: boolean; emailReceipt?: boolean },
  ) => req(`/payments/invoices/${invoiceId}/record`, { method: 'POST', body: JSON.stringify(body) }),
  listProperties: () => req('/properties'),
  createProperty: (b: any) => req('/properties', { method: 'POST', body: JSON.stringify(b) }),
  updateProperty: (id: string, b: any) => req(`/properties/${id}`, { method: 'PUT', body: JSON.stringify(b) }),
  deleteProperty: (id: string) => req(`/properties/${id}`, { method: 'DELETE' }),
  unitsForProperty: (propertyId: string) => req(`/properties/units?propertyId=${propertyId}`),
  createUnit: (propertyId: string, b: any) => req(`/properties/${propertyId}/units`, { method: 'POST', body: JSON.stringify(b) }),
  updateUnit: (id: string, b: any) => req(`/properties/units/${id}`, { method: 'PUT', body: JSON.stringify(b) }),
  deleteUnit: (id: string) => req(`/properties/units/${id}`, { method: 'DELETE' }),
  publishedListings: () => req('/listings/published'),
  allListings: () => req('/listings'),
  createListing: (b: { unitId: string; advertisedRent: number; availableFrom: string; description?: string; deposit?: number; adminFee?: number }) =>
    req('/listings', { method: 'POST', body: JSON.stringify(b) }),
  publishListing: (id: string) => req(`/listings/${id}/publish`, { method: 'POST' }),
  setListingStatus: (id: string, status: 'draft' | 'published' | 'paused' | 'closed') =>
    req(`/listings/${id}/status`, { method: 'POST', body: JSON.stringify({ status }) }),

  // Public rentals site (no auth) — used by rentals.<domain>
  publicListings: (vendor: string) => req(`/listings/public?vendor=${encodeURIComponent(vendor)}`),
  publicListing: (id: string) => req(`/listings/public/${id}`),
  applyToListing: (b: { listingId: string; applicantName: string; applicantEmail: string; applicantPhone?: string; details?: Record<string, unknown> }) =>
    req('/listings/applications', { method: 'POST', body: JSON.stringify(b) }),

  applications: () => req('/listings/applications'),
  screenApplication: (id: string, b: { monthlyIncome?: number; creditScore?: number }) =>
    req(`/listings/applications/${id}/screen`, { method: 'POST', body: JSON.stringify(b) }),
  approveApplication: (id: string, startDate: string) =>
    req(`/listings/applications/${id}/approve`, { method: 'POST', body: JSON.stringify({ startDate }) }),
  rejectApplication: (id: string) =>
    req(`/listings/applications/${id}/reject`, { method: 'POST' }),

  owners: () => req('/owners'),
  createOwner: (b: { name: string; managementFeePct?: number }) =>
    req('/owners', { method: 'POST', body: JSON.stringify(b) }),
  ownerStatements: (ownerId: string) => req(`/owners/${ownerId}/statements`),

  listDocuments: (ownerType: string, ownerId: string) => req(`/documents?ownerType=${ownerType}&ownerId=${ownerId}`),
  docUploadUrl: (b: { ownerType: string; ownerId: string; type: string; filename: string; contentType: string }) =>
    req('/documents/upload-url', { method: 'POST', body: JSON.stringify(b) }),
  docConfirm: (id: string) => req(`/documents/${id}/confirm`, { method: 'POST' }),
  docDownloadUrl: (id: string) => req(`/documents/${id}/download-url`),
  requestSignature: (id: string, signerEmail: string, signerName?: string) =>
    req(`/documents/${id}/signature`, { method: 'POST', body: JSON.stringify({ signerEmail, signerName }) }),

  // ---- utilities (municipal meters and readings) ----
  utilityMeters: (q?: { unitId?: string; propertyId?: string; limit?: number; offset?: number }) => {
    const p = new URLSearchParams();
    if (q?.unitId) p.set('unitId', q.unitId);
    if (q?.propertyId) p.set('propertyId', q.propertyId);
    if (q?.limit != null) p.set('limit', String(q.limit));
    if (q?.offset != null) p.set('offset', String(q.offset));
    const qs = p.toString();
    return req(`/utilities/meters${qs ? `?${qs}` : ''}`);
  },
  createUtilityMeter: (b: any) =>
    req('/utilities/meters', { method: 'POST', body: JSON.stringify(b) }),
  removeUtilityMeter: (id: string) =>
    req(`/utilities/meters/${id}/remove`, { method: 'POST' }),
  utilityReadings: (meterId: string, limit = 50) =>
    req(`/utilities/meters/${meterId}/readings?limit=${limit}`),
  captureUtilityReading: (b: any) =>
    req('/utilities/readings', { method: 'POST', body: JSON.stringify(b) }),
  utilityRecoveryGap: (q?: { propertyId?: string; from?: string; to?: string }) => {
    const p = new URLSearchParams();
    if (q?.propertyId) p.set('propertyId', q.propertyId);
    if (q?.from) p.set('from', q.from);
    if (q?.to) p.set('to', q.to);
    const qs = p.toString();
    return req(`/utilities/recovery-gap${qs ? `?${qs}` : ''}`);
  },
  listInspections: () => req('/inspections'),
  createInspection: (b: { unitId: string; type: string; leaseId?: string }) =>
    req('/inspections', { method: 'POST', body: JSON.stringify(b) }),
  recordInspectionItems: (id: string, items: any[]) =>
    req(`/inspections/${id}/items`, { method: 'POST', body: JSON.stringify({ items }) }),
  signoffInspection: (id: string) => req(`/inspections/${id}/signoff`, { method: 'POST' }),

  listApiKeys: () => req('/api-keys'),
  createApiKey: (name: string, scopes: string[]) => req('/api-keys', { method: 'POST', body: JSON.stringify({ name, scopes }) }),
  revokeApiKey: (id: string) => req(`/api-keys/${id}/revoke`, { method: 'POST' }),
  listNotifications: () => req('/notifications'),
  // ---- bank-statement reconciliation (the mode A rent path) ----
  previewStatement: (file: File) => reqForm('/statements/preview', fileForm(file)),
  commitStatement: (allocations: { invoiceId: string; amount: number; reference?: string }[]) =>
    req('/statements/commit', { method: 'POST', body: JSON.stringify({ allocations }) }),
  listLeases: () => req('/leasing'),
  listLeasesPaged: (q?: { limit?: number; offset?: number; expiringWithin?: number }) =>
    req(`/leasing?limit=${q?.limit ?? 50}&offset=${q?.offset ?? 0}${q?.expiringWithin ? `&expiringWithin=${q.expiringWithin}` : ''}`),
  leaseAgreementsAwaiting: () => req('/lease-agreements/awaiting'),
  openTickets: () => req('/maintenance/tickets/open'),
  addTenant: (b: { name: string; email: string; phone?: string; unitId: string; rentAmount: number; startDate: string; endDate?: string; referredByAgentId?: string }) =>
    req('/leasing/tenants', { method: 'POST', body: JSON.stringify(b) }),
  renewLease: (id: string, escalationPct: number, months: number) =>
    req(`/leasing/${id}/renew`, { method: 'POST', body: JSON.stringify({ escalationPct, months }) }),
  updateOwnerBanking: (id: string, banking: any) => req(`/owners/${id}/banking`, { method: 'PUT', body: JSON.stringify(banking) }),
  ownerBanking: (id: string) => req(`/owners/${id}/banking`),
  listProviders: (category?: string) => req(`/service-providers${category ? `?category=${category}` : ''}`),
  createProvider: (b: any) => req('/service-providers', { method: 'POST', body: JSON.stringify(b) }),
  updateProvider: (id: string, b: any) => req(`/service-providers/${id}`, { method: 'PUT', body: JSON.stringify(b) }),
  setProviderStatus: (id: string, status: string) => req(`/service-providers/${id}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
  generateStatement: (ownerId: string, period: string) =>
    req(`/owners/${ownerId}/statements/${period}`, { method: 'POST' }),
  payoutStatement: (statementId: string) =>
    req(`/owners/statements/${statementId}/payout`, { method: 'POST' }),

  // ── Subscription / billing (agency-facing) ──
  subscription: () => req('/subscription'),
  subscriptionInvoices: () => req('/subscription/invoices'),
  subscriptionCheckout: (id: string) => req(`/subscription/invoices/${id}/checkout`, { method: 'POST' }),
  adminSubInvoices: (status?: string) => req(`/admin/subscription-invoices${status ? `?status=${status}` : ''}`),
  runSubInvoices: (period?: string) => req('/admin/subscription-invoices/run', { method: 'POST', body: JSON.stringify({ period }) }),
  markSubInvoicePaid: (id: string, ref?: string) => req(`/admin/subscription-invoices/${id}/paid`, { method: 'POST', body: JSON.stringify({ ref }) }),
  voidSubInvoice: (id: string) => req(`/admin/subscription-invoices/${id}/void`, { method: 'POST' }),

  // ── Partner portal ──
  partnerOverview: () => req('/partner/overview'),
  partnerMe: () => req('/partner/me'),
  partnerAgencies: () => req('/partner/agencies'),
  partnerReferral: () => req('/partner/referral'),
  partnerLeaderboard: (window: 'month' | 'quarter' | 'all' = 'month') =>
    req(`/partner/leaderboard?window=${window}`),
  onboardAgency: (b: { agencyName: string; slug?: string; ownerName: string; ownerEmail: string; expectedUnits?: number }) =>
    req('/partner/agencies', { method: 'POST', body: JSON.stringify(b) }),
  partnerDeals: () => req('/partner/deals'),
  createDeal: (b: any) => req('/partner/deals', { method: 'POST', body: JSON.stringify(b) }),
  updateDeal: (id: string, b: any) => req(`/partner/deals/${id}`, { method: 'PUT', body: JSON.stringify(b) }),
  moveDealStage: (id: string, stage: string, lostReason?: string) =>
    req(`/partner/deals/${id}/stage`, { method: 'POST', body: JSON.stringify({ stage, lostReason }) }),
  partnerActivities: () => req('/partner/activities'),
  logPartnerActivity: (b: { type: string; summary?: string; dealId?: string }) =>
    req('/partner/activities', { method: 'POST', body: JSON.stringify(b) }),

  partnerCommissions: () => req('/partner/commissions'),
  partnerCommissionSummary: () => req('/partner/commissions/summary'),
  partnerBanking: () => req('/partner/banking'),
  updatePartnerBanking: (b: any) => req('/partner/banking', { method: 'PUT', body: JSON.stringify(b) }),

  // ── Platform admin: partners + commissions ──
  adminCommissions: (status?: string) => req(`/admin/commissions${status ? `?status=${status}` : ''}`),
  runCommissions: (period?: string) => req('/admin/commissions/run', { method: 'POST', body: JSON.stringify({ period }) }),
  approvePartnerCommission: (id: string) => req(`/admin/commissions/${id}/approve`, { method: 'POST' }),
  payPartnerCommission: (id: string, ref?: string) => req(`/admin/commissions/${id}/pay`, { method: 'POST', body: JSON.stringify({ ref }) }),
  cancelPartnerCommission: (id: string) => req(`/admin/commissions/${id}/cancel`, { method: 'POST' }),
  payoutRun: () => req('/admin/commissions/payout-run'),
  payPartnerPayout: (partnerId: string, ref?: string) =>
    req(`/admin/commissions/payout-run/${partnerId}/pay`, { method: 'POST', body: JSON.stringify({ ref }) }),
  selfDealingReport: () => req('/admin/commissions/self-dealing'),
  validateRef: (code: string) => req(`/partners/ref/${encodeURIComponent(code)}`),
  publicSignup: (b: { ref: string; agencyName: string; ownerName: string; ownerEmail: string }) => req('/partners/signup', { method: 'POST', body: JSON.stringify(b) }),
  adminSignups: () => req('/admin/signups'),
  approveSignup: (vendorId: string) => req(`/admin/signups/${vendorId}/approve`, { method: 'POST' }),
  adminPartners: () => req('/admin/partners'),
  createPartner: (b: any) => req('/admin/partners', { method: 'POST', body: JSON.stringify(b) }),
  setPartnerStatus: (id: string, status: string) => req(`/admin/partners/${id}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
  addPartnerMember: (id: string, email: string, name?: string) => req(`/admin/partners/${id}/members`, { method: 'POST', body: JSON.stringify({ email, name }) }),

  // ── Platform admin: partner vetting (KYC/KYB) applications ──
  partnerApplications: (status?: string) => req(`/admin/partner-applications${status ? `?status=${status}` : ''}`),
  partnerApplication: (id: string) => req(`/admin/partner-applications/${id}`),
  reviewPartnerApplication: (id: string) => req(`/admin/partner-applications/${id}/review`, { method: 'POST' }),
  approvePartnerApplication: (id: string, b: { commissionRate?: number; commissionMonths?: number }) =>
    req(`/admin/partner-applications/${id}/approve`, { method: 'POST', body: JSON.stringify(b) }),
  rejectPartnerApplication: (id: string, reason?: string) =>
    req(`/admin/partner-applications/${id}/reject`, { method: 'POST', body: JSON.stringify({ reason }) }),
  requestInfoPartnerApplication: (id: string, note?: string) =>
    req(`/admin/partner-applications/${id}/request-info`, { method: 'POST', body: JSON.stringify({ note }) }),
  resendPartnerApplicationLink: (id: string) =>
    req(`/admin/partner-applications/${id}/resend-link`, { method: 'POST' }),

  // ── Public: partner application (no auth), two stages ──
  /** Stage 1: contact details only. Returns no token — the link is emailed. */
  startPartnerApplication: (b: { contactName?: string; contactEmail: string; contactPhone?: string; source?: string }):
    Promise<{ id: string; emailed: boolean }> =>
    req('/partner-applications', { method: 'POST', body: JSON.stringify(b) }),
  /** Stage 2: load the saved draft behind the emailed link. */
  resumePartnerApplication: (id: string, token: string): Promise<any> =>
    req(`/partner-applications/${id}?token=${encodeURIComponent(token)}`),
  /** Stage 2: save vetting details (repeatable, partial). */
  savePartnerApplication: (id: string, token: string, b: any) =>
    req(`/partner-applications/${id}`, { method: 'PATCH', body: JSON.stringify({ ...b, token }) }),
  /** Ask for a fresh link when theirs expired. */
  resendMyPartnerApplication: (id: string) =>
    req(`/partner-applications/${id}/resend`, { method: 'POST' }),
  submitPartnerApplication: (id: string, token: string) =>
    req(`/partner-applications/${id}/submit`, { method: 'POST', body: JSON.stringify({ token }) }),
  uploadApplicationDoc: async (id: string, token: string, docType: string, file: File): Promise<any> => {
    const form = new FormData();
    form.append('file', file, file.name);
    form.append('token', token);
    form.append('docType', docType);
    const res = await fetch(`${API_BASE}/partner-applications/${id}/documents`, { method: 'POST', body: form });
    if (!res.ok) {
      const b = await res.json().catch(() => ({ message: res.statusText }));
      throw new Error((Array.isArray(b.message) ? b.message.join(', ') : b.message) || `Upload failed (${res.status})`);
    }
    return res.json();
  },

  portalSummary: () => req('/portal/summary'),
  portalProperties: () => req('/portal/properties'),
  portalStatements: () => req('/portal/statements'),
  portalBanking: () => req('/portal/banking'),
  updatePortalBanking: (b: any) => req('/portal/banking', { method: 'PUT', body: JSON.stringify(b) }),

  messageInbox: () => req('/messages/inbox'),
  messageThread: (id: string) => req(`/messages/conversations/${id}`),
  messageReply: (id: string, body: string) => req(`/messages/conversations/${id}/reply`, { method: 'POST', body: JSON.stringify({ body }) }),
  messageSetStatus: (id: string, status: 'open' | 'closed') => req(`/messages/conversations/${id}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
  messageUnread: () => req('/messages/unread-count'),

  // Lease e-sign
  getLeaseToSign: (ref: string) => req(`/lease-agreements/sign/${ref}`),
  signLease: (ref: string, fullName: string) =>
    req(`/lease-agreements/sign/${ref}/complete`, { method: 'POST', body: JSON.stringify({ fullName }) }),
  leaseAgreements: () => req('/lease-agreements'),
  sendLeaseForSigning: (leaseId: string) => req(`/lease-agreements/for-lease/${leaseId}`, { method: 'POST' }),
  getLeaseTemplate: () => req('/lease-agreements/template'),
  setLeaseTemplate: (template: string) =>
    req('/lease-agreements/template', { method: 'PUT', body: JSON.stringify({ template }) }),
  uploadLeaseTemplateFile: (file: File): Promise<{ templateFileUrl: string }> =>
    reqForm('/lease-agreements/template-file', fileForm(file)),
  clearLeaseTemplateFile: () => req('/lease-agreements/template-file', { method: 'DELETE' }),

  // Smart lease parsing
  parseLeasePdf: (file: File) => reqForm('/lease-parsing', fileForm(file)),
  confirmExtraction: (id: string) => req(`/lease-parsing/${id}/confirm`, { method: 'POST' }),

  // Agents & commissions
  agents: () => req('/agents'),
  createAgent: (b: any) => req('/agents', { method: 'POST', body: JSON.stringify(b) }),
  updateAgent: (id: string, b: any) => req(`/agents/${id}`, { method: 'PUT', body: JSON.stringify(b) }),
  setAgentStatus: (id: string, status: 'active' | 'inactive') => req(`/agents/${id}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
  agentStatement: (id: string) => req(`/agents/${id}/statement`),
  agentCommissions: (agentId?: string, status?: string) =>
    req(`/agents/commissions${agentId || status ? `?${agentId ? `agentId=${agentId}` : ''}${agentId && status ? '&' : ''}${status ? `status=${status}` : ''}` : ''}`),
  recordCommission: (b: any) => req('/agents/commissions', { method: 'POST', body: JSON.stringify(b) }),
  approveCommission: (id: string) => req(`/agents/commissions/${id}/approve`, { method: 'POST' }),
  payCommission: (id: string, reference?: string) => req(`/agents/commissions/${id}/pay`, { method: 'POST', body: JSON.stringify({ reference }) }),
  cancelCommission: (id: string) => req(`/agents/commissions/${id}/cancel`, { method: 'POST' }),

  brandingSettings: () => req('/settings/branding'),
  updateBranding: (body: any) => req('/settings/branding', { method: 'PUT', body: JSON.stringify(body) }),
  vatSettings: () => req('/settings/vat'),
  invoicingSettings: () => req('/settings/invoicing'),
  updateInvoicingSettings: (body: { billUtilities?: boolean; numberPrefix?: string; numberFormat?: 'yearly' | 'continuous'; dueDay?: number; continueFrom?: number }) => req('/settings/invoicing', { method: 'PUT', body: JSON.stringify(body) }),
  // Staff users: the owner manages them; `staffMe` is any staff member's own access.
  staffMe: () => req('/staff/me'),
  staffList: () => req('/staff'),
  staffAdd: (b: { name: string; email: string; permissions: string[] }) => req('/staff', { method: 'POST', body: JSON.stringify(b) }),
  staffSetPermissions: (id: string, permissions: string[]) => req(`/staff/${id}`, { method: 'PATCH', body: JSON.stringify({ permissions }) }),
  staffRemove: (id: string) => req(`/staff/${id}`, { method: 'DELETE' }),
  adminStaffLimit: (vendorId: string) => req(`/admin/agencies/${vendorId}/staff-limit`),
  setAdminStaffLimit: (vendorId: string, limit: number | null) => req(`/admin/agencies/${vendorId}/staff-limit`, { method: 'PUT', body: JSON.stringify({ limit }) }),
  updateVatSettings: (body: { registered: boolean; number?: string; legalName?: string; address?: string }) => req('/settings/vat', { method: 'PUT', body: JSON.stringify(body) }),
  // Company addressee on a lease's invoices (name, VAT no., address).
  leaseBilling: (leaseId: string) => req(`/invoices/lease-billing/${leaseId}`),
  setLeaseBilling: (leaseId: string, b: { name?: string; vatNumber?: string; address?: string }) =>
    req(`/invoices/lease-billing/${leaseId}`, { method: 'PUT', body: JSON.stringify(b) }),
  billingGaps: () => req('/invoices/billing-gaps'),
  markInvoiceDelivered: (id: string) => req(`/invoices/${id}/delivered`, { method: 'POST' }),
  invoiceCreditNotes: (id: string) => req(`/invoices/${id}/credit-notes`),
  createCreditNote: (id: string, b: { amount: number; reason: string; email?: boolean }) =>
    req(`/invoices/${id}/credit-notes`, { method: 'POST', body: JSON.stringify(b) }),
  sendCreditNote: (id: string) => req(`/credit-notes/${id}/send`, { method: 'POST' }),
  emailStatement: (leaseId: string, from: string, to: string) =>
    req(`/invoices/lease-statement/${leaseId}/email`, { method: 'POST', body: JSON.stringify({ from, to }) }),
  // Tenant invoices: the list, a once-off invoice, resend. The document itself
  // is fetchAuthedText('/invoices/:id/html') and downloadAuthed('/invoices/:id/pdf').
  invoices: (q: { kind?: string; status?: string; q?: string; limit?: number; offset?: number }) => {
    const p = new URLSearchParams();
    Object.entries(q).forEach(([k, v]) => { if (v !== undefined && v !== '') p.set(k, String(v)); });
    return req(`/invoices?${p.toString()}`);
  },
  invoiceLeaseMeters: (leaseId: string) => req(`/invoices/lease-meters/${leaseId}`),
  addLeaseMeter: (leaseId: string, b: { kind: string; label?: string; serial?: string }) =>
    req(`/invoices/lease-meters/${leaseId}`, { method: 'POST', body: JSON.stringify(b) }),
  invoiceLeaseOptions: (q: string) => req(`/invoices/lease-options?q=${encodeURIComponent(q)}`),
  createInvoice: (b: { leaseId: string; dueDate: string; lines: Array<{ itemCode?: string; description: string; quantity: number; rate: number; vatType: string }> }) =>
    req('/invoices', { method: 'POST', body: JSON.stringify(b) }),
  resendInvoice: (id: string) => req(`/invoices/${id}/resend`, { method: 'POST' }),
  tenantArrears: (asAt: string, basis: 'due' | 'month') => req(`/reporting/tenant-arrears?asAt=${asAt}&basis=${basis}`),
  remindArrears: (tenantId: string) => req(`/invoices/remind-arrears/${tenantId}`, { method: 'POST' }),
  invoiceItems: (all = false) => req(`/invoice-items${all ? '?all=1' : ''}`),
  createInvoiceItem: (b: any) => req('/invoice-items', { method: 'POST', body: JSON.stringify(b) }),
  updateInvoiceItem: (id: string, b: any) => req(`/invoice-items/${id}`, { method: 'PATCH', body: JSON.stringify(b) }),
  quotes: (q: { status?: string; q?: string; limit?: number; offset?: number }) => {
    const p = new URLSearchParams();
    Object.entries(q).forEach(([k, v]) => { if (v !== undefined && v !== '') p.set(k, String(v)); });
    return req(`/quotes?${p.toString()}`);
  },
  quote: (id: string) => req(`/quotes/${id}`),
  receipts: (q: { q?: string; limit?: number; offset?: number }) => {
    const p = new URLSearchParams();
    if (q.q) p.set('q', q.q);
    p.set('limit', String(q.limit ?? 50)); p.set('offset', String(q.offset ?? 0));
    return req(`/receipts?${p.toString()}`);
  },
  unreceiptedPayments: () => req('/receipts/unreceipted'),
  receipt: (id: string) => req(`/receipts/${id}`),
  createReceipt: (b: any) => req('/receipts', { method: 'POST', body: JSON.stringify(b) }),
  receiptFromPayment: (paymentId: string, email = false) => req(`/receipts/from-payment/${paymentId}`, { method: 'POST', body: JSON.stringify({ email }) }),
  sendReceipt: (id: string) => req(`/receipts/${id}/send`, { method: 'POST' }),
  createQuote: (b: any) => req('/quotes', { method: 'POST', body: JSON.stringify(b) }),
  updateQuote: (id: string, b: any) => req(`/quotes/${id}`, { method: 'PUT', body: JSON.stringify(b) }),
  deleteQuote: (id: string) => req(`/quotes/${id}`, { method: 'DELETE' }),
  sendQuote: (id: string) => req(`/quotes/${id}/send`, { method: 'POST' }),
  acceptQuote: (id: string) => req(`/quotes/${id}/accept`, { method: 'POST' }),
  declineQuote: (id: string) => req(`/quotes/${id}/decline`, { method: 'POST' }),
  convertQuote: (id: string, dueDate: string) => req(`/quotes/${id}/convert`, { method: 'POST', body: JSON.stringify({ dueDate }) }),
  bankingSettings: () => req('/settings/banking'),
  updateBankingSettings: (b: { bank: string; accountHolder: string; accountType?: string; accountNumber: string; branchCode: string }) =>
    req('/settings/banking', { method: 'PUT', body: JSON.stringify(b) }),
};
