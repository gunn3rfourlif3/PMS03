/**
 * Shared by the crawler and the journeys: config, and signing in without the
 * login form (code read from Mailpit; OTP=123456 overrides).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const CFG = JSON.parse(readFileSync(resolve('scripts/crawl/crawl.config.json'), 'utf8'));
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export async function readCodeFromMailpit(mailpit, email, since) {
  const q = encodeURIComponent(`to:${email} subject:"Your sign-in code"`);
  for (let i = 0; i < 30; i += 1) {
    try {
      const list = await (await fetch(`${mailpit}/api/v1/search?query=${q}&limit=5`)).json();
      const fresh = (list.messages || []).find((m) => Date.parse(m.Created) >= since - 2000);
      if (fresh) {
        const msg = await (await fetch(`${mailpit}/api/v1/message/${fresh.ID}`)).json();
        const m = /code is (\d{4,8})/.exec(msg.Text || '') || /(\d{6})/.exec(msg.Text || '');
        if (m) return m[1];
      }
    } catch {
      /* Mailpit not up yet: keep polling */
    }
    await sleep(500);
  }
  throw new Error(`no sign-in code for ${email} in Mailpit (${mailpit}) after 15s`);
}

export async function signIn({ api, mailpit }, email) {
  const since = Date.now();
  const req = await fetch(`${api}/auth/otp/request`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ destination: email }),
  });
  if (!req.ok) throw new Error(`otp/request ${req.status}: ${(await req.text()).slice(0, 200)}`);
  const code = process.env.OTP?.trim() || (await readCodeFromMailpit(mailpit, email, since));
  const ver = await fetch(`${api}/auth/otp/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ destination: email, code }),
  });
  if (!ver.ok) throw new Error(`otp/verify ${ver.status}: ${(await ver.text()).slice(0, 200)}`);
  const { accessToken } = await ver.json();
  if (!accessToken) throw new Error('otp/verify returned no accessToken');
  return accessToken;
}

/** A browser context that starts signed in, in the given language. */
export async function signedInContext(browser, { base, token, locale, viewport }) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript(
    ([tok, loc, org]) => {
      if (location.origin !== org) return;
      try {
        if (!localStorage.getItem('__crawl_init')) {
          localStorage.setItem('pms_admin_token', tok);
          localStorage.setItem('pms.locale', loc);
          localStorage.setItem('__crawl_init', '1');
        }
      } catch { /* storage refused: the page shows the login, which is reported */ }
    },
    [token, locale, new URL(base).origin],
  );
  return context;
}
