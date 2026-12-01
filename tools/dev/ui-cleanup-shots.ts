// Dev tool: screenshots of the daily pages at desktop width, EN, for two accounts (Owner, Operations department).
//   pnpm exec tsx tools/dev/ui-cleanup-shots.ts --out docs/plans/ui-cleanup/before
import { chromium } from 'playwright-core';
import { credentials } from './credentials.ts';

const args = process.argv.slice(2);
const arg = (k: string, d: string) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1]! : d);
const base = arg('base', 'http://localhost:3000'), out = arg('out', 'docs/plans/ui-cleanup/before');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
for (const [who, tag] of [['owner', 'owner'], ['dept.operations', 'ops']] as const) {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await ctx.addCookies([{ name: 'lang', value: 'en', url: base }]);
  const page = await ctx.newPage();
  await page.addInitScript("document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = 'nextjs-portal { display: none !important; }'; document.head.appendChild(s); });");
  const c = credentials(who);
  await page.goto(`${base}/sign-in`); await page.fill('input[name=email]', c.email); await page.fill('input[name=password]', c.password); await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 20_000 });
  const shot = async (name: string, url: string) => {
    try { await page.goto(`${base}${url}`, { waitUntil: 'load' }); await page.waitForTimeout(1200); await page.screenshot({ path: `${out}/${tag}-${name}.png`, fullPage: false }); console.log('saved', tag, name, page.url().replace(base, '')); } catch (e) { console.log('FAILED', tag, name, String(e).slice(0, 80)); }
  };
  await shot('home', '/today'); await shot('jobs', '/jobs'); await shot('tasks', '/tasks'); await shot('inbox', '/inbox'); await shot('quotes', '/modules/quotes'); await shot('tracking', '/tracking');
  await page.goto(`${base}/jobs`, { waitUntil: 'load' });
  const job = await page.locator('a[href^="/jobs/"]:not([href="/jobs/new"])').first().getAttribute('href');
  if (job) await shot('job', job);
  await page.goto(`${base}/shipments`, { waitUntil: 'load' });
  const sh = await page.locator('a[href^="/shipments/"]:not([href="/shipments/new"]):not([href="/shipments/deleted"])').first().getAttribute('href');
  if (sh) { await shot('shipment', sh); }
  await page.goto(`${base}/review`, { waitUntil: 'load' });
  const rv = await page.locator('a[href^="/review/"]').first().getAttribute('href');
  if (rv) await shot('review', rv);
  await ctx.close();
}
await browser.close();
