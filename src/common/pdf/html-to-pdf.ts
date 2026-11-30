import { Logger } from '@nestjs/common';
import { existsSync } from 'fs';

/**
 * HTML → A4 PDF with headless Chromium (playwright-core).
 *
 * In the API image Chromium comes from the OS package (Dockerfile:
 * `apk add chromium`), found via CHROMIUM_PATH or the usual Alpine paths. In
 * development, with no system Chromium, playwright-core falls back to the
 * browser Playwright installed for the crawler.
 *
 * One browser is kept and reused (a launch costs about a second; a bill run
 * emails hundreds of invoices), with a fresh page per document. If the browser
 * dies it is relaunched on the next call.
 */
const logger = new Logger('HtmlToPdf');
let browser: Promise<any> | null = null;

function executablePath(): string | undefined {
  const candidates = [process.env.CHROMIUM_PATH, '/usr/bin/chromium-browser', '/usr/bin/chromium'];
  return candidates.find((p) => !!p && existsSync(p));
}

async function getBrowser(): Promise<any> {
  if (!browser) {
    // Required lazily: the API must start (and serve everything else) on a
    // machine where Chromium is missing; only PDF rendering then fails.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { chromium } = require('playwright-core');
    const path = executablePath();
    browser = chromium.launch({
      ...(path ? { executablePath: path } : {}),
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none'],
    }).then((b: any) => {
      b.on('disconnected', () => { browser = null; });
      return b;
    }).catch((e: any) => {
      browser = null;
      throw e;
    });
  }
  return browser;
}

export async function htmlToPdf(html: string): Promise<Buffer> {
  const b = await getBrowser();
  const page = await b.newPage();
  try {
    // A document that references a remote image (an agency logo) must not hang
    // the render on a sealed network: give it a few seconds, then print anyway.
    await page.setContent(html, { waitUntil: 'load', timeout: 8000 }).catch((e: any) => {
      logger.warn(`setContent did not finish loading: ${e?.message ?? e}`);
    });
    await page.evaluate(() => (document as any).fonts?.ready).catch(() => undefined);
    const pdf = await page.pdf({ format: 'A4', printBackground: true, margin: { top: '0', right: '0', bottom: '0', left: '0' } });
    return Buffer.from(pdf);
  } finally {
    await page.close().catch(() => undefined);
  }
}
