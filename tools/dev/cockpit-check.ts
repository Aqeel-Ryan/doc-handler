// Dev tool: drives the agent prototype's surfaces in the installed Chrome and saves screenshots.
//   pnpm seed:agent-demo --reset && pnpm exec tsx tools/dev/cockpit-check.ts --base http://localhost:3000 --out /tmp/shots
// Flow: the cockpit shows the MRS-4448 cards; Send tapped in the WhatsApp simulator replies with a confirm link and leaves
// the card open; the confirm page shows the exact message; "Already corrected" chosen with key 2 on the cockpit closes
// that card, and the simulator stops showing it. Nothing is sent (sending is wired in Slice 2).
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
const cards = cockpit.locator('.ck-card');
check(await cards.count() === 2, 'cockpit shows the two MRS-4448 cards');
await shot(cockpit, 'cockpit-start');

const sim = await ctx.newPage();
await sim.setViewportSize({ width: 390, height: 844 });
await sim.goto(`${base}/sim/whatsapp`, { waitUntil: 'networkidle' });
await sim.getByRole('button', { name: 'Send', exact: true }).click();
await sim.getByRole('link', { name: 'Check and send' }).waitFor();
check(true, 'Send in the simulator replies with a confirm link');
await shot(sim, 'sim-after-send-tap');

await cockpit.reload({ waitUntil: 'networkidle' });
check(await cards.count() === 2, 'the Send tap in a chat left the card open');

const href = await sim.getByRole('link', { name: 'Check and send' }).getAttribute('href');
const confirm = await ctx.newPage();
await confirm.goto(`${base}${href}`, { waitUntil: 'networkidle' });
check((await confirm.locator('.ck-draft').innerText()).includes('MRS-4448'), 'the confirm page shows the exact message');
await shot(confirm, 'confirm-page');

// Key 2 on the selected card. Select the in-house card first.
await cockpit.locator('.ck-card', { hasText: 'yours to correct' }).click();
await cockpit.keyboard.press('2');
await cockpit.waitForFunction(() => document.querySelectorAll('.ck-card').length === 1, null, { timeout: 10_000 });
check(true, 'key 2 chose "Already corrected" and the card left the cockpit');
await cockpit.locator('.ck-card').first().getByRole('button', { name: 'Timeline' }).click();
await cockpit.locator('.ck-timeline').waitFor();
await shot(cockpit, 'cockpit-after-choice');

await sim.waitForFunction(() => !document.body.innerText.includes('yours to correct'), null, { timeout: 10_000 });
check(true, 'the simulator caught up with the cockpit choice');
await shot(sim, 'sim-after-cockpit-choice');
await browser.close();
