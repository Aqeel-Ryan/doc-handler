// Dev tool: drives the agent prototype's WhatsApp simulator in the installed Chrome and saves screenshots.
//   pnpm seed:agent-demo --reset && pnpm exec tsx tools/dev/decisions-check.ts --base http://localhost:3000 --out /tmp/shots
// Flow on MRS-4448: the simulator shows two cards; Check and send opens the confirm page with the exact message and
// leaves the card open; "I'll call them" moves the chase to waiting on others; Not an error with a reason (on its
// signed-in page) closes the in-house card, and the simulator catches up. Nothing is sent.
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
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const sim = await ctx.newPage();
sim.on('pageerror', (e) => console.log(`page error: ${e.message}`));
const c = credentials('owner');
await sim.goto(`${base}/sign-in`);
await sim.fill('input[name=email]', c.email);
await sim.fill('input[name=password]', c.password);
await sim.click('button[type=submit]');
await sim.waitForURL((u) => !u.pathname.startsWith('/sign-in'));

await sim.goto(`${base}/sim/whatsapp`, { waitUntil: 'networkidle' });
const cards = sim.locator('.sim-msg:has(.sim-btns)');
check(await cards.count() === 2, 'the simulator shows the two MRS-4448 cards');
await shot(sim, 'sim-start');

const [confirm] = await Promise.all([ctx.waitForEvent('page'), sim.getByRole('button', { name: /Check and send/ }).click()]);
await confirm.waitForLoadState('networkidle');
check(new URL(confirm.url()).pathname.startsWith('/decisions/confirm/'), 'Check and send opens the confirm page directly');
check((await confirm.locator('.ck-draft').innerText()).includes('Our ref: MRS-4448'), 'the confirm page shows the exact message');
await shot(confirm, 'confirm-page');
await confirm.close();

await sim.reload({ waitUntil: 'networkidle' });
check(await cards.count() === 2, 'opening the confirm page left the card open');

// "I'll call them" on the chase card: recorded from the chat.
await cards.filter({ hasText: 'Draft to the shipper' }).getByRole('button', { name: /call them/ }).click();
await sim.waitForFunction(() => document.querySelectorAll('.sim-msg:has(.sim-btns)').length === 1, null, { timeout: 10_000 });
check((await sim.locator('.sim-msg.out').last().innerText()).includes('call them'), '“I’ll call them” is recorded from the chat');

// Not an error, with a reason, on the in-house card: opens its signed-in page.
const [reason] = await Promise.all([ctx.waitForEvent('page'), cards.first().getByRole('button', { name: /Not an error/ }).click()]);
await reason.waitForLoadState('networkidle');
check(new URL(reason.url()).pathname.startsWith('/decisions/not-an-error/'), 'Not an error opens its signed-in page');
await shot(reason, 'not-an-error');
await reason.fill('textarea', 'The arrival notice count was corrected by phone with the agent');
await reason.getByRole('button', { name: 'Mark as not an error' }).click();
await reason.getByRole('status').waitFor();
await reason.close();

await sim.waitForFunction(() => document.querySelectorAll('.sim-msg:has(.sim-btns)').length === 0, null, { timeout: 10_000 });
check(true, 'Not an error closed the problem, and the simulator caught up');
await shot(sim, 'sim-done');
await browser.close();
