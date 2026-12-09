// MEASURES THE INBOX UNDER LOAD (round 5.4; test only): sign in as Sara on the e2e stack seeded by seed-speed.ts, then time what a person waits for. Browser times are wall clock in Chrome
// (Playwright), median of RUNS (default 5) after one warm-up; API times are the same routes called with the session cookie, timed by the client (includes the network on this machine).
//   E2E_API_PORT=4330 E2E_WEB_PORT=3330 pnpm exec tsx tools/scripts/measure-speed.ts [label]   writes e2e/.results/speed-<label>.json
// Refuses a stack whose web address is not a loopback one. No model is called, nothing is changed in the mailbox except what opening a mail does (reading marks nothing; decision 31).
import fs from 'node:fs';
import { chromium } from '@playwright/test';

const web = `http://127.0.0.1:${process.env.E2E_WEB_PORT ?? 3110}`;
const RUNS = Number(process.env.RUNS ?? 5);
const label = process.argv[2] ?? 'run';
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const out: Record<string, { ms: number[]; median: number; max: number }> = {};
let keeping = false;
const rec = (k: string, v: number) => { if (!keeping) return; (out[k] ??= { ms: [], median: 0, max: 0 }).ms.push(Math.round(v)); };

async function newPage() {
  const browser = await chromium.launch({ channel: 'chrome' });
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: 'en-GB' });
  await ctx.addCookies([{ name: 'lang', value: 'en', url: web }]);
  const page = await ctx.newPage();
  await page.goto(`${web}/sign-in`);
  await page.locator('input[name="email"]').fill('sara@e2e.test');
  await page.locator('input[name="password"]').fill('e2e-coordinator-password-1');
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL('**/inbox**');
  return { browser, ctx, page };
}
const timed = async (k: string, f: () => Promise<void>) => { const t = performance.now(); await f(); rec(k, performance.now() - t); };

const { browser, page } = await newPage();
const apiBase = await page.evaluate(() => (document.querySelector('meta[name="api-base"]') as HTMLMetaElement | null)?.content ?? '');
void apiBase;
// find the API path the screen uses
const seen: string[] = [];
page.on('request', (r) => { const u = new URL(r.url()); if (/inbox/.test(u.pathname)) seen.push(u.pathname + u.search); });
await page.goto(`${web}/inbox`);
await page.getByTestId('mail-row').first().waitFor();
const prefix = seen.find((s) => /\/messages/.test(s))?.split('/inbox')[0] ?? '';
console.log('API prefix seen by the screen:', JSON.stringify(prefix), seen.slice(0, 6));
const mailbox = (await page.evaluate(async (p) => (await (await fetch(`${p}/inbox/mailboxes`, { credentials: 'include' })).json()) as { items: Array<{ id: string; kind: string }> }, prefix)).items.find((m) => m.kind === 'personal')!.id;
const A = async (k: string, p: string) => {
  const ms = await page.evaluate(async ([pp]) => { const t = performance.now(); const r = await fetch(pp!, { credentials: 'include' }); const b = await r.text(); return { ms: performance.now() - t, status: r.status, size: b.length }; }, [`${prefix}${p}`]);
  rec(k, ms.ms); if (ms.status !== 200) console.log('  !', k, ms.status);
  return ms;
};

for (let run = -1; run < RUNS; run++) {   // run -1 is the warm-up (not kept)
  keeping = run >= 0;
  // ---- first paint of the inbox list: folder pane + list, from a navigation
  await timed('browser: inbox first paint (folder pane + 25 rows)', async () => { await page.goto(`${web}/inbox`); await page.getByTestId('folders').waitFor(); await page.getByTestId('mail-row').first().waitFor(); });
  await timed('browser: smart folders counts shown', async () => { await page.getByTestId('smart-count-needs_me').waitFor(); });
  // ---- opening a mail
  await timed('browser: open a mail (click row to body shown)', async () => { await page.getByTestId('mail-row').nth(3).click(); await page.getByTestId('conversation').waitFor(); await page.getByTestId('msg').first().waitFor(); });
  // ---- opening an RFQ row's pane (a bunch row from the list)
  await timed('browser: open an RFQ mail (conversation + right pane)', async () => { await page.getByTestId('mail-row').filter({ has: page.getByTestId('rfq-chip') }).first().click(); await page.locator('[data-testid="rfq-pane"][data-step]').waitFor(); });
  // ---- the smart folders
  for (const sf of ['needs_me', 'waiting_partners', 'waiting_customer', 'won', 'passed_on']) {
    await timed(`browser: smart folder ${sf} (rows shown)`, async () => { await page.getByTestId(`smart-${sf}`).click(); await page.locator(`[data-testid="smart-view"][data-smart="${sf}"]`).waitFor(); await page.getByTestId('smart-row').first().waitFor(); });
  }
  // ---- open the pane of a smart-folder row
  await timed('browser: open the pane of a smart-folder RFQ row', async () => { await page.getByTestId('smart-row').first().click(); await page.locator('[data-testid="rfq-pane"][data-step]').waitFor(); });
  // ---- back to Inbox and switch folders
  await page.goto(`${web}/inbox`); await page.getByTestId('mail-row').first().waitFor();
  await timed('browser: switch folder to Archive (rows shown)', async () => { const r = page.waitForResponse((x) => /messages\?folder=archive/.test(x.url())); await page.getByTestId('folders').getByRole('button', { name: /^Archive/ }).click(); await r; await page.getByTestId('mail-row').first().waitFor(); });
  // ---- search (whole mailbox)
  await timed('browser: search "speed 2" (results shown)', async () => { const r = page.waitForResponse((x) => /messages\?.*q=speed/.test(x.url())); await page.getByTestId('mail-search').fill('speed 2'); await page.keyboard.press('Enter'); await r; await page.getByTestId('mail-row').first().waitFor(); });
  // ---- deep link: the RFQ pane straight from an address
  const first = await page.evaluate(async (p) => ((await (await fetch(`${p}/inbox/rfqs?folder=needs_me&limit=1`, { credentials: 'include' })).json()) as { items: Array<{ rfqId: string }> }).items[0]!.rfqId, prefix);
  await timed('browser: deep link /inbox?rfq=<id> (pane shown)', async () => { await page.goto(`${web}/inbox?rfq=${first}`); await page.locator('[data-testid="rfq-pane"][data-step]').waitFor(); });
  // ---- the server side (same routes, from the page)
  await A('api: GET /inbox/mailboxes', '/inbox/mailboxes');
  await A('api: GET folders (counts)', `/inbox/${mailbox}/folders`);
  await A('api: GET messages inbox limit 25', `/inbox/${mailbox}/messages?limit=25`);
  await A('api: GET messages search q=speed', `/inbox/${mailbox}/messages?q=speed&scope=all&limit=25`);
  await A('api: GET messages filter unread sort from', `/inbox/${mailbox}/messages?filter=unread&sort=from&limit=25`);
  const list = await page.evaluate(async ([p, m]) => ((await (await fetch(`${p}/inbox/${m}/messages?limit=50`, { credentials: 'include' })).json()) as { items: Array<{ id: string; threadId: string; rfq?: { id: string } }> }).items, [prefix, mailbox] as const);
  const rfqIds = list.filter((i) => i.rfq).map((i) => i.rfq!.id).slice(0, 50);
  const plain = list.find((i) => !i.rfq)!;
  await A('api: GET one message', `/inbox/${mailbox}/messages/${encodeURIComponent(plain.id)}`);
  await A('api: GET one thread', `/inbox/${mailbox}/threads/${encodeURIComponent(plain.threadId)}`);
  if (rfqIds.length) await A(`api: GET work (rfqWork, ${rfqIds.length} ids)`, `/inbox/work?ids=${rfqIds.join(',')}`);
  const panelRfq = rfqIds[0];
  if (panelRfq) { await A('api: GET panel (rfqId)', `/inbox/panel?rfqId=${panelRfq}&look=0`); await A('api: GET bunch', `/inbox/bunch/${panelRfq}?look=0`); }
  for (const sf of ['needs_me', 'waiting_partners', 'waiting_customer', 'won', 'passed_on']) await A(`api: GET rfqs ${sf} (page + counts)`, `/inbox/rfqs?folder=${sf}&limit=100`);
}
for (const v of Object.values(out)) { v.median = median(v.ms); v.max = Math.max(...v.ms); }
for (const [k, v] of Object.entries(out)) console.log(`${String(v.median).padStart(6)} ms  (max ${String(v.max).padStart(6)})  ${k}`);
fs.mkdirSync('e2e/.results', { recursive: true });
fs.writeFileSync(`e2e/.results/speed-${label}.json`, JSON.stringify(out, null, 1));
await browser.close();
