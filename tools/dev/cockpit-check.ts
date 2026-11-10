// Dev tool: drives the agent prototype's surfaces in the installed Chrome and saves screenshots.
//   pnpm seed:agent-demo --reset && pnpm exec tsx tools/dev/cockpit-check.ts --base http://localhost:3000 --out /tmp/shots
// Flow on MRS-4448: the cockpit shows two cards; Check and send in the simulator opens the confirm page with the exact
// message and leaves the card open; key 2 ("I'll call them") on the cockpit moves it to waiting on others; Not an
// error with a reason closes the in-house card; the cockpit goes dark and the simulator catches up. Nothing is sent.
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { credentials } from './credentials.ts';

const args = process.argv.slice(2);
const arg = (k: string, d: string) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1]! : d);
const base = arg('base', 'http://localhost:3000');
const out = arg('out', 'docs/design/built');
fs.mkdirSync(out, { recursive: true });
const shot = async (p: Page, name: string) => { await p.screenshot({ path: path.join(out, `${name}.png`), fullPage: true }); console.log(`saved ${name}.png`); };
const check = (ok: boolean, what: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) process.exitCode = 1; };

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const cockpit = await ctx.newPage();
cockpit.on('pageerror', (e) => console.log(`page error: ${e.message}`));
const c = credentials('owner');
await cockpit.goto(`${base}/sign-in`);
await cockpit.fill('input[name=email]', c.email);
await cockpit.fill('input[name=password]', c.password);
await cockpit.click('button[type=submit]');
await cockpit.waitForURL((u) => !u.pathname.startsWith('/sign-in'));

await cockpit.goto(`${base}/cockpit`, { waitUntil: 'networkidle' });
const cards = cockpit.locator('article.ck-card');
check(await cards.count() === 2, 'cockpit shows the two MRS-4448 cards');
check((await cockpit.locator('.ck-top').innerText()).includes('2 shipments'), 'the corners name what they count');
await shot(cockpit, 'cockpit-start');

const sim = await ctx.newPage();
await sim.setViewportSize({ width: 390, height: 844 });
await sim.goto(`${base}/sim/whatsapp`, { waitUntil: 'networkidle' });
check(await sim.locator('input, textarea').count() === 0, 'no text box in the simulator yet');
await shot(sim, 'sim-start');
const [confirm] = await Promise.all([ctx.waitForEvent('page'), sim.getByRole('button', { name: /Check and send/ }).click()]);
await confirm.waitForLoadState('networkidle');
check(new URL(confirm.url()).pathname.startsWith('/cockpit/confirm/'), 'Check and send opens the confirm page directly');
check((await confirm.locator('.ck-draft').innerText()).includes('Our ref: MRS-4448'), 'the confirm page shows the exact message');
await shot(confirm, 'confirm-page');
await confirm.close();

await cockpit.reload({ waitUntil: 'networkidle' });
check(await cards.count() === 2, 'opening the confirm page left the card open');

// Key 2 on the chase card: "I'll call them".
await cockpit.locator('article.ck-card', { hasText: 'Draft to the shipper' }).click();
await cockpit.keyboard.press('2');
await cockpit.waitForFunction(() => document.querySelectorAll('article.ck-card').length === 1, null, { timeout: 10_000 });
check((await cockpit.locator('.ck-top').innerText()).includes('1 waiting on others'), '“I’ll call them” moves the problem to waiting on others');

// Not an error, with a reason, on the in-house card.
await cockpit.locator('article.ck-card').first().getByRole('button', { name: /Not an error/ }).click();
await cockpit.waitForURL(/\/cockpit\/not-an-error\//);
await shot(cockpit, 'not-an-error');
await cockpit.fill('textarea', 'The arrival notice count was corrected by phone with the agent');
await cockpit.getByRole('button', { name: 'Mark as not an error' }).click();
await cockpit.getByRole('status').waitFor();
await cockpit.goto(`${base}/cockpit`, { waitUntil: 'networkidle' });
check(await cards.count() === 0, 'Not an error closed the problem and its card');
check((await cockpit.locator('.ck-quiet').innerText()).startsWith('Nothing needs you.'), 'the cockpit is dark again');
await shot(cockpit, 'cockpit-dark');

await sim.waitForFunction(() => document.body.innerText.includes('Nothing needs you'), null, { timeout: 10_000 });
check(true, 'the simulator caught up with the cockpit');
await browser.close();
