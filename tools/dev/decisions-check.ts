// Dev tool: drives the agent prototype's WhatsApp simulator in the installed Chrome and saves screenshots.
//   pnpm seed:agent-demo --reset && pnpm exec tsx tools/dev/decisions-check.ts --base http://localhost:3000 --out /tmp/shots
// Flow on MRS-4448: the simulator shows two cards; Check and send replies with a link to the confirm page, which shows
// the exact message; "I'll call them" is recorded from the chat; a typed question gets the help line; Not an error
// replies with a link to its signed-in page, where a reason closes the problem. Nothing is sent.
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
await sim.waitForFunction(() => document.querySelectorAll('.sim-msg:has(.sim-btns)').length === 2, null, { timeout: 10_000 });
check(await cards.count() === 2, 'the simulator shows the two MRS-4448 cards');
check(await sim.locator('.sim-input input').count() === 1, 'the simulator has a text box');
await shot(sim, 'sim-start');

// A tap gets a reply; a Send tap's reply links to the signed-in confirm page.
const replies = () => sim.locator('.sim-msg:not(.out):not(:has(.sim-btns))');
const replyCount = async () => replies().count();
const tapAndWait = async (card: ReturnType<typeof cards.filter>, name: RegExp) => {
  const before = await replyCount();
  await card.getByRole('button', { name }).click();
  await sim.waitForFunction((n) => document.querySelectorAll('.sim-msg:not(.out):not(:has(.sim-btns))').length > n, before, { timeout: 10_000 });
  return replies().last();
};
const chase = cards.filter({ hasText: 'Draft to the shipper' });
const sendReply = await tapAndWait(chase, /Check and send/);
const [confirm] = await Promise.all([ctx.waitForEvent('page'), sendReply.locator('a[href*="/decisions/confirm/"]').click()]);
await confirm.waitForLoadState('networkidle');
check(new URL(confirm.url()).pathname.startsWith('/decisions/confirm/'), 'Check and send replies with the confirm page');
check((await confirm.locator('.ck-draft').innerText()).includes('Our ref: MRS-4448'), 'the confirm page shows the exact message');
await shot(confirm, 'confirm-page');
await confirm.close();

// "I'll call them": recorded from the chat.
check((await (await tapAndWait(chase, /call them/)).innerText()).includes('waiting on them'), '“I’ll call them” is recorded from the chat');

// Typed help, then Not an error on the in-house card: its reply links to the signed-in reason page.
await sim.fill('.sim-input input', 'what is happening?');
await sim.keyboard.press('Enter');
await sim.waitForFunction(() => document.body.innerText.includes('Tap an option on a card'), null, { timeout: 10_000 });
check(true, 'a typed question gets the help line');
const inHouse = cards.filter({ hasNotText: 'Draft to the shipper' });
const reasonReply = await tapAndWait(inHouse, /Not an error/);
const [reason] = await Promise.all([ctx.waitForEvent('page'), reasonReply.locator('a[href*="/decisions/not-an-error/"]').click()]);
await reason.waitForLoadState('networkidle');
check(new URL(reason.url()).pathname.startsWith('/decisions/not-an-error/'), 'Not an error replies with its signed-in page');
await shot(reason, 'not-an-error');
await reason.fill('textarea', 'The arrival notice count was corrected by phone with the agent');
await reason.getByRole('button', { name: 'Mark as not an error' }).click();
await reason.getByRole('status').waitFor();
check((await reason.getByRole('status').innerText()).includes('The problem is closed'), 'Not an error closed the problem');
await reason.close();
await shot(sim, 'sim-done');
await browser.close();
