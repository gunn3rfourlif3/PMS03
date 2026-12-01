import { DEFAULT_THEME, resolveTheme, resolveThemeChoice } from './theme';

describe('resolveTheme', () => {
  it('is light when unset — the production case', () => {
    expect(resolveTheme(undefined)).toBe('light');
    expect(resolveTheme(null)).toBe('light');
    expect(resolveTheme('')).toBe('light');
    expect(DEFAULT_THEME).toBe('light');
  });

  it('serves dark when a deployment asks for it', () => {
    expect(resolveTheme('dark')).toBe('dark');
  });

  it('ignores case and surrounding space, so a hand-edited env file still works', () => {
    expect(resolveTheme('  DARK ')).toBe('dark');
    expect(resolveTheme('Light')).toBe('light');
  });

  // A typo must not blank the shell for staff who are working.
  it('degrades an unknown value to light rather than throwing', () => {
    expect(resolveTheme('drak')).toBe('light');
    expect(resolveTheme('midnight')).toBe('light');
  });
});

describe('resolveThemeChoice', () => {
  it('gives production (env unset) light and no switch, whatever the cookie says', () => {
    expect(resolveThemeChoice(undefined, 'dark')).toEqual({ theme: 'light', toggle: false });
    expect(resolveThemeChoice('', null)).toEqual({ theme: 'light', toggle: false });
  });

  it('uses the env value as the default when the viewer has not chosen', () => {
    expect(resolveThemeChoice('light', undefined)).toEqual({ theme: 'light', toggle: true });
    expect(resolveThemeChoice('dark', '')).toEqual({ theme: 'dark', toggle: true });
  });

  it("lets the viewer's cookie win", () => {
    expect(resolveThemeChoice('light', 'dark')).toEqual({ theme: 'dark', toggle: true });
    expect(resolveThemeChoice('dark', 'LIGHT')).toEqual({ theme: 'light', toggle: true });
  });

  it('ignores a junk cookie', () => {
    expect(resolveThemeChoice('light', 'purple')).toEqual({ theme: 'light', toggle: true });
  });
});
