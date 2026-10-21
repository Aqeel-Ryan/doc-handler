// Dev tool: screenshots of the running app at desktop and phone width, using the installed Chrome.
//   pnpm exec tsx tools/dev/screenshots.ts --out docs/design/built --pages today,review [--login owner]
// --login reads the account from .local-credentials (git-ignored; written by pnpm db:seed). Nothing is printed from it.
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { credentials } from './credentials.ts';

const args = process.argv.slice(2);
const arg = (k: string, dflt?: string) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : dflt);
const base = arg('base', 'http://localhost:3000')!;
const out = arg('out', 'docs/design/built')!;
const pages = (arg('pages', 'today')!).split(',');
const login = arg('login');
const widths: Array<[string, number, number]> = [['1360', 1360, 1000], ['390', 390, 844]];

const ROUTES: Record<string, string> = {
  today: '/today', review: '/review', guided: '/guided', signin: '/sign-in', team: '/team', shipments: '/shipments',
  account: '/account', settings: '/settings', help: '/help', audit: '/audit',
};

async function signIn(page: Page, who: string) {
  const c = credentials(who);
  await page.goto(`${base}/sign-in`);
  await page.fill('input[name=email]', c.email);
  await page.fill('input[name=password]', c.password);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 20_000 });
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
fs.mkdirSync(out, { recursive: true });
for (const [label, width, height] of widths) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, isMobile: width < 500, hasTouch: width < 500 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') console.log(`console error: ${m.text().slice(0, 4000)}`); });
  page.on('pageerror', (e) => console.log(`page error: ${e.message.slice(0, 400)}`));
  if (login) await signIn(page, login);
  for (const p of pages) {
    const route = ROUTES[p] ?? p;
    await page.goto(`${base}${route}`, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    const file = path.join(out, `${p.replace(/[^a-z0-9]+/gi, '-')}-${label}.png`);
    await page.screenshot({ path: file, fullPage: true });
    console.log(`saved ${file}`);
  }
  await ctx.close();
}
await browser.close();
