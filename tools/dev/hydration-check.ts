// Dev tool: fails on any React hydration warning. Opens Today and a shipment page (with problems, documents, a Voyage panel and a
// Documents checklist) as Owner and as Sales A, at 1360 and 390 px, several times each, with the dev app.
//   pnpm exec tsx tools/dev/hydration-check.ts [--rounds 3]
// The dev build prints a console error whose text names the mismatch; a production build would not, so run this against `next dev`.
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { credentials } from './credentials.ts';

const base = 'http://localhost:3000';
const rounds = Number(process.argv.includes('--rounds') ? process.argv[process.argv.indexOf('--rounds') + 1] : 3);
const HYDRATION = /hydrat|did not match|didn't match|server rendered HTML|Text content does not match/i;
const results: Array<[string, boolean, string]> = [];
const check = (name: string, ok: boolean, detail = '') => { results.push([name, ok, detail]); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };

const sessions = new Map<string, Awaited<ReturnType<BrowserContext['storageState']>>>();
async function open(browser: Browser, who: string, width: number) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 1000 }, isMobile: width < 500, hasTouch: width < 500, ...(sessions.has(who) ? { storageState: sessions.get(who) } : {}) });
  await ctx.addInitScript('window.__name = (f) => f');
  const page = await ctx.newPage();
  if (!sessions.has(who)) {
    const c = credentials(who);
    await page.goto(`${base}/sign-in`);
    await page.fill('input[name=email]', c.email); await page.fill('input[name=password]', c.password); await page.click('button[type=submit]');
    await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 30_000 });
    sessions.set(who, await ctx.storageState());
  }
  return { ctx, page };
}
async function api(page: Page, method: string, p: string, body?: unknown) {
  return page.evaluate(async ([m, url, b]) => {
    const csrf = document.cookie.split('; ').find((x) => x.startsWith('marsa_csrf='))?.slice(11) ?? '';
    const r = await fetch(`/api/proxy${url}`, { method: m as string, headers: { 'content-type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, [method, p, body] as const);
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
let pages: string[] = [];
{
  // a shipment that shows everything the pages can show: pick the dev shipment with the most open problems
  const o = await open(browser, 'owner', 1360);
  await o.page.goto(`${base}/help`, { waitUntil: 'domcontentloaded' });
  const list = await api(o.page, 'GET', '/shipments');
  const rows = (list.body?.shipments ?? list.body ?? []) as Array<{ id: string; open_findings?: number }>;
  pages = ['/today', '/review', '/alerts', ...rows.sort((a, b) => (b.open_findings ?? 0) - (a.open_findings ?? 0)).slice(0, 2).map((r) => `/shipments/${r.id}`)];
  await api(o.page, 'POST', '/settings/tracking', { enabled: true });
  await o.ctx.close();
}
for (const who of ['owner', 'sales.a']) {
  for (const width of [1360, 390]) {
    const { ctx, page } = await open(browser, who, width);
    const seen: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') { const t = m.text(); if (HYDRATION.test(t)) seen.push(`${page.url().replace(base, '')}: ${t.replace(/\s+/g, ' ').slice(0, 700)}`); } });
    page.on('pageerror', (e) => { if (HYDRATION.test(e.message)) seen.push(`${page.url().replace(base, '')}: ${e.message.slice(0, 300)}`); });
    for (let r = 0; r < rounds; r++) {
      for (const p of pages) {
        await page.goto(`${base}${p}`, { waitUntil: 'networkidle' }).catch(() => {});
        await page.waitForTimeout(1200);
      }
    }
    check(`${who}@${width}: no hydration warning on ${pages.length} pages x ${rounds} loads`, seen.length === 0, seen[0] ?? '');
    await ctx.close();
  }
}
{ const o = await open(browser, 'owner', 1360); await o.page.goto(`${base}/help`, { waitUntil: 'domcontentloaded' }); await api(o.page, 'POST', '/settings/tracking', { enabled: false }); await o.ctx.close(); }
await browser.close();
const bad = results.filter((r) => !r[1]).length;
console.log(`${results.length - bad} of ${results.length} passed`);
process.exit(bad ? 1 : 0);
