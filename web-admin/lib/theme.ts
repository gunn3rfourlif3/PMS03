/**
 * Which theme a deployment serves.
 *
 * THE SAME GATE AS `DEPLOYMENT_LOCALE`, for the same reason. Dark exists for a
 * client demo; every production container leaves `DEPLOYMENT_THEME` unset and
 * gets light, so no agency wakes up to a repainted back office because a demo
 * needed one.
 *
 * UNKNOWN DEGRADES TO LIGHT rather than throwing — the call `resolveLocale`
 * makes, and deliberately NOT the one `resolveDeploymentProfile` makes. That
 * one throws because falling back would unseal an installation someone
 * configured to be closed. A wrong theme is cosmetic; a wrong profile is a
 * security change. Failing soft here, hard there, is the difference.
 */

export type Theme = 'light' | 'dark';

export const DEFAULT_THEME: Theme = 'light';

const THEMES: readonly Theme[] = ['light', 'dark'];

export function resolveTheme(value?: string | null): Theme {
  const raw = (value ?? '').trim().toLowerCase();
  if (!raw) return DEFAULT_THEME;
  return (THEMES as readonly string[]).includes(raw) ? (raw as Theme) : DEFAULT_THEME;
}

/** The cookie a viewer's own choice is kept in, read by the layout so the
 *  first paint is already in their theme. */
export const THEME_COOKIE = 'locare-theme';

/**
 * The theme to serve, and whether staff may switch it.
 *
 * A deployment that SETS `DEPLOYMENT_THEME` gets a light/dark switch, with the
 * env value as its default and the viewer's cookie on top. One that leaves it
 * unset — every production container — keeps today's light theme and no
 * switch, so no agency's back office changes under it.
 */
export function resolveThemeChoice(envValue?: string | null, cookieValue?: string | null): { theme: Theme; toggle: boolean } {
  const env = (envValue ?? '').trim();
  if (!env) return { theme: DEFAULT_THEME, toggle: false };
  const cookie = (cookieValue ?? '').trim().toLowerCase();
  const theme = (THEMES as readonly string[]).includes(cookie) ? (cookie as Theme) : resolveTheme(env);
  return { theme, toggle: true };
}

/** A light-theme brand deep enough to carry white text: a brand chosen to
 *  glow on dark (Midnight Masquerade's mint) washes out on white. */
export const LIGHT_BRAND_MIX = (brand: string) => `color-mix(in srgb, ${brand} 45%, #0B3526)`;
