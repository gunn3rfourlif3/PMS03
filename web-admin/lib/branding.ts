'use client';

// Brand constants + host parsing live in ./brand-shared (no 'use client') so the
// root layout can resolve the brand from the request Host header during SSR.
// This module keeps the browser-only helpers.
export type { Branding } from './brand-shared';
export {
  VENDOR_SLUG,
  PLATFORM_DOMAIN,
  DEFAULT_BRANDING,
  LOCARE_BRAND,
  brandKeyFromHost,
  isPlatformHostFor,
  brandForHost,
} from './brand-shared';

import { Branding, VENDOR_SLUG, PLATFORM_DOMAIN, brandKeyFromHost } from './brand-shared';
import { LIGHT_BRAND_MIX } from './theme';

const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? 'http://localhost:3000/api';

// Resolve the brand key from the hostname so each subdomain loads its agency's
// theme: app.dantalan.co.za -> dantalan.co.za (matched via vendors.custom_domain).
// Falls back to VENDOR_SLUG when there's no usable hostname (SSR/localhost).
export function brandKey(): string {
  const host = typeof window !== 'undefined' && window.location ? window.location.hostname : '';
  return host ? brandKeyFromHost(host) : VENDOR_SLUG;
}

/** True when the current host is the Locare platform (not an agency). */
export function isPlatformHost(): boolean {
  return brandKey() === PLATFORM_DOMAIN;
}

export async function fetchBranding(slug: string): Promise<Branding> {
  const res = await fetch(`${API_BASE}/branding/${slug}`);
  if (!res.ok) throw new Error(`branding ${res.status}`);
  return res.json();
}

const SYSTEM_STACK =
  '"Plus Jakarta Sans", -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
// Headings share the body face at display weight, as on the marketing site.
// Sora was dropped when the fonts were self-hosted; naming it here would fall
// through to a system face and quietly mismatch the rest of the UI.
const HEADING_STACK =
  '"Plus Jakarta Sans", -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

/** Push a resolved theme into CSS custom properties + inject the web font. */
export function applyTheme(b: Branding) {
  if (typeof document === 'undefined') return;
  const r = document.documentElement.style;
  const c = b.colors;
  // Set by the server from DEPLOYMENT_THEME (and, where the deployment has a
  // light/dark switch, the viewer's cookie) before this runs. The switch calls
  // this again after flipping the attribute, so every branch below must also
  // UNDO what the other theme set, not just set its own.
  const root = document.documentElement;
  const dark = root.dataset.theme === 'dark';
  // A deployment with the switch owns its surfaces in globals.css in BOTH
  // themes, and keeps the menu exactly as the dark theme draws it.
  const themable = root.hasAttribute('data-themable');

  // The agency's own colours always apply — that is the whole point of a
  // white-label product. --nav-brand is the colour as recorded, which the
  // menu keeps in both themes on a switchable deployment.
  r.setProperty('--nav-brand', c.brand);
  r.setProperty('--nav-onbrand', c.onBrand);
  r.setProperty('--accent', c.accent);
  if (themable && !dark) {
    // A brand picked to glow on near-black washes out on white; deepen it
    // for the light pages only.
    r.setProperty('--brand', LIGHT_BRAND_MIX(c.brand));
    r.setProperty('--onbrand', '#ffffff');
  } else {
    r.setProperty('--brand', c.brand);
    r.setProperty('--onbrand', c.onBrand);
  }

  // SURFACES BELONG TO THE THEME, NOT TO THE BRANDING RECORD.
  //
  // Every record carries a full light palette — ink #16181d, bg #f6f7f6, card
  // #ffffff — and these are INLINE styles on :root, which outrank
  // `:root[data-theme="dark"]` in the cascade no matter how that block is
  // written. Setting them unconditionally repainted a dark deployment light
  // the instant the branding fetch resolved, which looked like the theme flag
  // being ignored rather than being overwritten a moment later.
  //
  // So the record's surfaces apply only on a plain light deployment; in dark,
  // and on a switchable one, globals.css owns them.
  const surfaces: [string, string][] = [
    ['--tint', c.tint], ['--ink', c.ink], ['--muted', c.muted], ['--line', c.line],
    ['--bg', c.bg], ['--card', c.card], ['--danger', c.danger],
    ['--dangerbg', c.dangerBg], ['--success', c.success],
  ];
  for (const [k, v] of surfaces) {
    if (!dark && !themable) r.setProperty(k, v);
    else r.removeProperty(k);
  }

  // Same rule for type: an agency that names a typeface gets it in either
  // theme, but 'System' must not overwrite the theme's own stack.
  const named = b.font.family && b.font.family !== 'System';
  const namedHead = b.font.headingFamily && b.font.headingFamily !== 'System';
  if (named) r.setProperty('--font', `"${b.font.family}", ${SYSTEM_STACK}`);
  else if (!dark) r.setProperty('--font', SYSTEM_STACK);
  else r.removeProperty('--font');
  if (namedHead) r.setProperty('--font-heading', `"${b.font.headingFamily}", ${SYSTEM_STACK}`);
  else if (!dark) r.setProperty('--font-heading', HEADING_STACK);
  else r.removeProperty('--font-heading');

  if (b.font.webUrl && !document.getElementById('brand-font')) {
    const link = document.createElement('link');
    link.id = 'brand-font'; link.rel = 'stylesheet'; link.href = b.font.webUrl;
    document.head.appendChild(link);
  }
  document.title = `${b.name} — Back-office`;
}
