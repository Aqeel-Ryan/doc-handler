import fs from 'node:fs';
import { chromium, type Browser } from 'playwright-core';
import { assertNoPlaceholder, assertNoPlaceholderIn } from '@spot/kernel';
import { quoteHtml, type QuotePdfData } from './html.ts';

/**
 * Headless Chromium through playwright-core, one browser for the process (opened on first use, closed after a minute idle).
 * Where Chromium is: PDF_CHROME_PATH first; else the usual places on a Mac and on Linux; else Playwright's own download or the installed Chrome channel.
 * A page made here can never reach out: scripts are off and every request except an inline data: URL is refused, so a stray <img src=http://...> makes no request.
 */
export class PdfEngineMissing extends Error {
  constructor(detail: string) {
    super(`The quotation PDF could not be made: no headless Chromium was found. Set PDF_CHROME_PATH to a Chrome or Chromium program, or run \`pnpm exec playwright install chromium\`. (${detail})`);
    this.name = 'PdfEngineMissing';
  }
}

export const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
];

/** The program PDF_CHROME_PATH names, else the first usual place that exists; null when neither. */
export function chromePath(env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = fs.existsSync): string | null {
  if (env.PDF_CHROME_PATH) return exists(env.PDF_CHROME_PATH) ? env.PDF_CHROME_PATH : null;
  return CHROME_CANDIDATES.find(exists) ?? null;
}

let browser: Promise<Browser> | null = null;
let idle: NodeJS.Timeout | null = null;

async function launch(): Promise<Browser> {
  if (process.env.PDF_CHROME_PATH && !fs.existsSync(process.env.PDF_CHROME_PATH)) throw new PdfEngineMissing(`PDF_CHROME_PATH points to ${process.env.PDF_CHROME_PATH}, which does not exist`);
  const tries: Array<Parameters<typeof chromium.launch>[0]> = [];
  const found = chromePath();
  if (found) tries.push({ executablePath: found });
  tries.push({}, { channel: 'chrome' });
  let last: unknown;
  for (const o of tries) { try { return await chromium.launch({ headless: true, chromiumSandbox: process.env.PDF_CHROME_SANDBOX === '1', ...o }); } catch (e) { last = e; } }
  throw new PdfEngineMissing(String((last as Error)?.message ?? last).split('\n')[0]!);
}

/** True when a Chromium can be started here (tests that need one skip with a reason when it is false). */
export async function pdfEngineAvailable(): Promise<boolean> {
  try { browser ??= launch().catch((e) => { browser = null; throw e; }); await browser; return true; } catch { return false; }
}

export async function renderHtmlPdf(html: string): Promise<Uint8Array> {
  assertNoPlaceholder('a PDF', html);   // name shield (decision 28): no placeholder in a document
  browser ??= launch().catch((e) => { browser = null; throw e; });
  const b = await browser;
  if (idle) clearTimeout(idle);
  const context = await b.newContext({ javaScriptEnabled: false, acceptDownloads: false, serviceWorkers: 'block' });
  await context.route('**/*', (r) => { const u = r.request().url(); return u.startsWith('data:') || u === 'about:blank' ? r.continue() : r.abort(); });
  const page = await context.newPage();
  try {
    await page.setContent(html, { waitUntil: 'load' });
    return new Uint8Array(await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true }));
  } finally {
    await context.close().catch(() => undefined);
    idle = setTimeout(() => { const p = browser; browser = null; void p?.then((x) => x.close()).catch(() => undefined); }, 60_000);
    idle.unref?.();
  }
}

let override: ((d: QuotePdfData) => Promise<Uint8Array>) | null = null;
/** Tests of the API that have no Chromium (or want no browser) replace the renderer; null puts the real one back. Never set in the running product. */
export const setPdfRendererForTests = (fn: ((d: QuotePdfData) => Promise<Uint8Array>) | null): void => { override = fn; };
export const renderQuotePdf = (d: QuotePdfData): Promise<Uint8Array> => { assertNoPlaceholderIn('the quotation PDF', d); return override ? override(d) : renderHtmlPdf(quoteHtml(d)); };

/** Closes the shared browser now (tests, shutdown). */
export async function closePdfEngine(): Promise<void> { const p = browser; browser = null; if (idle) clearTimeout(idle); await p?.then((x) => x.close()).catch(() => undefined); }
