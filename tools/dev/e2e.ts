// Dev tool: end-to-end checks in the installed Chrome against the running dev app.
//   pnpm exec tsx tools/dev/e2e.ts            (needs pnpm db:seed accounts in .local-credentials)
// 1. Screenshots: Sign in, Today, Review, Guided, Team at 1360 and 390 px → docs/design/built/
// 2. The live page against the design tokens (font, colours, radii, 44 px controls)
// 3. Keyboard only: sign in and add a shipment (Sales A), no mouse
// 4. Role-aware Today: a Finance person (invited through the UI flow) sees "Open" only; then deactivated again
// Writes docs/design/built/checks.md. Prints no secret.
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import { credentials } from './credentials.ts';
import { reportFrontmatter } from './report-frontmatter.ts';

const base = 'http://localhost:3000';
const out = 'docs/design/built';
const results: Array<[string, boolean, string]> = [];
const check = (name: string, ok: boolean, detail = '') => { results.push([name, ok, detail]); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };

async function context(browser: Browser, width: number) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 1000 }, isMobile: width < 500, hasTouch: width < 500 });
  // tsx (esbuild keepNames) wraps functions passed to page.evaluate in __name(); define it in the page.
  await ctx.addInitScript('window.__name = (f) => f');
  return ctx;
}
async function signIn(page: Page, who: string) {
  const c = credentials(who);
  await page.goto(`${base}/sign-in`);
  await page.fill('input[name=email]', c.email);
  await page.fill('input[name=password]', c.password);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 30_000 });
}
/** Calls the API from inside the signed-in page (cookie + CSRF header), like the app does. */
async function api(page: Page, method: string, p: string, body?: unknown) {
  return page.evaluate(async ([m, url, b]) => {
    const csrf = document.cookie.split('; ').find((x) => x.startsWith('marsa_csrf='))?.slice(11) ?? '';
    const r = await fetch(`/api/proxy${url}`, { method: m as string, headers: { 'content-type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, [method, p, body] as const);
}
async function shot(page: Page, name: string, width: number) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, `${name}-${width}.png`), fullPage: true });
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
fs.mkdirSync(out, { recursive: true });

// ── keyboard only (Sales A, first visit → guided) ──
// "First visit" is a state of the account, and other checks (and people) finish the tour for Sales A. So the test puts the account back
// into "has not started the tour" through the app's own call (reopen the tour) before it signs in again with the keyboard.
{
  const ctx0 = await context(browser, 1360);
  const p0 = await ctx0.newPage();
  await signIn(p0, 'sales.a');
  await api(p0, 'POST', '/auth/onboarding', { done: false });
  await ctx0.close();
}
{
  const ctx = await context(browser, 1360);
  const page = await ctx.newPage();
  const c = credentials('sales.a');
  await page.goto(`${base}/sign-in`);
  await page.keyboard.type(c.email);           // the email field has focus on load
  await page.keyboard.press('Tab');
  await page.keyboard.type(c.password);
  await page.keyboard.press('Enter');
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 30_000 });
  await page.waitForURL((u) => u.pathname.startsWith('/guided'), { timeout: 15_000 }).catch(() => {});
  check('keyboard: sign in', true, new URL(page.url()).pathname);
  check('first visit opens the guided first shipment', page.url().includes('/guided'), new URL(page.url()).pathname);
  if (!page.url().includes('/guided')) await page.goto(`${base}/guided`);
  await page.waitForSelector('input[maxlength="64"]');
  const ref = `KB-${Date.now().toString(36).toUpperCase()}`;
  await page.keyboard.type(ref);              // the reference field has focus
  await page.keyboard.press('Enter');
  await page.waitForURL((u) => u.search.includes('shipment='), { timeout: 30_000 });
  await page.waitForSelector('.dropzone', { timeout: 30_000 });
  check('keyboard: add a shipment', true, ref);
  // Every focusable thing on the guided step shows a focus ring
  await page.keyboard.press('Tab');
  const ring = await page.evaluate(() => getComputedStyle(document.activeElement as Element).outlineWidth);
  check('keyboard: focus ring visible (3px)', ring === '3px', ring);
  for (const w of [1360, 390]) {
    await page.setViewportSize({ width: w, height: w < 500 ? 844 : 1000 });
    await shot(page, 'guided', w);
  }
  await api(page, 'POST', '/auth/onboarding', { done: true });
  await ctx.close();
}

// ── Sign in page ──
for (const w of [1360, 390]) {
  const ctx = await context(browser, w);
  const page = await ctx.newPage();
  await page.goto(`${base}/sign-in`, { waitUntil: 'networkidle' });
  await shot(page, 'signin', w);
  await ctx.close();
}

// ── Owner: Today, Review, Team; token checks ──
for (const w of [1360, 390]) {
  const ctx = await context(browser, w);
  const page = await ctx.newPage();
  await signIn(page, 'owner');
  await api(page, 'POST', '/auth/onboarding', { done: true });
  for (const [name, route] of [['today', '/today'], ['review', '/review'], ['team', '/team']] as const) {
    await page.goto(`${base}${route}`, { waitUntil: 'networkidle' });
    await shot(page, name, w);
  }
  if (w === 1360) {
    await page.goto(`${base}/today`, { waitUntil: 'networkidle' });
    const s = await page.evaluate(() => {
      const css = (sel: string, prop: string) => { const el = document.querySelector(sel); return el ? getComputedStyle(el).getPropertyValue(prop) : null; };
      const controls = [...document.querySelectorAll('main .button, main .btn, main input, main select, .sidebar .side-link, .sidebar .button, .user-chip')]
        .filter((el) => (el as HTMLElement).offsetParent !== null)
        .map((el) => ({ h: el.getBoundingClientRect().height, t: (el.textContent || (el as HTMLInputElement).placeholder || el.tagName).trim().slice(0, 30) }));
      return {
        font: getComputedStyle(document.body).fontFamily, fontLoaded: document.fonts.check('16px Figtree'), bg: getComputedStyle(document.body).backgroundColor,
        ink: getComputedStyle(document.body).color, base: getComputedStyle(document.body).fontSize,
        h1: css('main h1', 'font-size'), h1w: css('main h1', 'font-weight'), h2: css('main h2', 'font-size'), cardTitle: css('main .card-title', 'font-size'),
        cardRadius: css('main .card', 'border-radius'), cardShadow: css('main .card', 'box-shadow'), cardBorder: css('main .card', 'border-top-color'),
        primary: css('.sidebar .button.primary', 'background-color'), buttonRadius: css('.sidebar .button.primary', 'border-radius'),
        primaryH: document.querySelector('.sidebar .button.primary')?.getBoundingClientRect().height ?? null,
        chipRadius: css('main .chip', 'border-radius'), chipSize: css('main .chip', 'font-size'), pillRadius: css('main .status-pill', 'border-radius'),
        navActive: css('.side-link[aria-current="page"]', 'background-color'), searchRadius: css('.search input', 'border-radius'),
        sidebarBg: css('.side-col', 'background-color'),
        small: controls.filter((x) => x.h < 44),
      };
    });
    check('font: Figtree, self-hosted and loaded', s.font.startsWith('Figtree') && s.fontLoaded, s.font);
    check('ground #F5F6F4', s.bg === 'rgb(245, 246, 244)', s.bg);
    check('ink #16242C', s.ink === 'rgb(22, 36, 44)', s.ink);
    check('base 16px', s.base === '16px', s.base);
    check('h1 34px 700', s.h1 === '34px' && s.h1w === '700', `${s.h1} ${s.h1w}`);
    check('h2 22px', s.h2 === '22px', String(s.h2));
    check('card title 19px', s.cardTitle === '19px', String(s.cardTitle));
    check('cards 16px radius, hairline, no shadow', s.cardRadius === '16px' && s.cardShadow === 'none' && s.cardBorder === 'rgb(221, 226, 224)', `${s.cardRadius} ${s.cardShadow} ${s.cardBorder}`);
    check('accent #0B6B73 on primary button, 12px radius, 46–52px tall', s.primary === 'rgb(11, 107, 115)' && s.buttonRadius === '12px' && (s.primaryH ?? 0) >= 46 && (s.primaryH ?? 99) <= 52, `${s.primary} ${s.buttonRadius} ${s.primaryH}`);
    check('chips 8px radius, 14px', s.chipRadius === '8px' && s.chipSize === '14px', `${s.chipRadius} ${s.chipSize}`);
    check('summary pills fully rounded', s.pillRadius === '999px', String(s.pillRadius));
    check('nav active = accent 12% on white', s.navActive === 'rgb(226, 237, 238)' || /color\(srgb 0\.88/.test(String(s.navActive)) || String(s.navActive).includes('0.886'), String(s.navActive));
    check('search 12px radius', s.searchRadius === '12px', String(s.searchRadius));
    check('dark navy sidebar', s.sidebarBg === 'rgb(23, 48, 59)', String(s.sidebarBg));
    check('every visible control at least 44px tall', s.small.length === 0, JSON.stringify(s.small.slice(0, 5)));
  }
  if (w === 390) {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check('phone width: no sideways scrolling on Team', overflow <= 1, `${overflow}px`);
    await page.goto(`${base}/today`, { waitUntil: 'networkidle' });
    const o2 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check('phone width: no sideways scrolling on Today', o2 <= 1, `${o2}px`);
  }
  await ctx.close();
}

// ── Role-aware Today: a Finance person sees the same lists with "Open" only ──
{
  const ctx = await context(browser, 1360);
  const owner = await ctx.newPage();
  await signIn(owner, 'owner');
  const email = `finance.e2e.${Date.now().toString(36)}@marsa.local`;
  const inv = await api(owner, 'POST', '/team/invites', { email, role: 'finance' });
  const ctx2 = await context(browser, 1360);
  const fin = await ctx2.newPage();
  await fin.goto(`${base}/invite/${inv.body.token}`, { waitUntil: 'networkidle' });
  check('invite page names the role in plain words', (await fin.textContent('main'))?.includes('You can see every shipment and export data') ?? false);
  await fin.fill('input[name=name]', 'Finance Check');
  await fin.fill('input[name=password]', `pw-${Math.random().toString(36).slice(2)}-${Date.now()}`);
  await fin.click('button[type=submit]');
  await fin.waitForURL((u) => u.pathname.startsWith('/today'), { timeout: 30_000 });
  await fin.waitForLoadState('networkidle');
  const labels = await fin.$$eval('main a.button, main button', (els) => els.map((e) => e.textContent?.trim()));
  check('Finance: no "Look at it", "Check it" or "Ask … to fix it"', !labels.some((l) => /Look at it|Check it|to fix it/.test(l ?? '')), labels.slice(0, 6).join(' | '));
  check('Finance: "Open" offered', labels.includes('Open'));
  check('Finance: no New shipment button', !(await fin.$('.sidebar .button.primary')));
  await shot(fin, 'today-finance', 1360);
  const me = await api(fin, 'GET', '/me');
  const del = await api(owner, 'PATCH', `/team/users/${me.body.user.id}`, { status: 'deactivated' });
  check('cleanup: e2e Finance account deactivated', del.status === 200);
  await ctx2.close();
  await ctx.close();
}

await browser.close();
const md = ['# Browser checks (tools/dev/e2e.ts)', '', `Run ${new Date().toISOString()} against the dev app in Chrome (headless).`, '', '| Check | Result | Detail |', '|---|---|---|',
  ...results.map(([n, ok, d]) => `| ${n} | ${ok ? 'pass' : '**FAIL**'} | ${d.replace(/\|/g, '/')} |`)].join('\n');
fs.writeFileSync(path.join(out, 'checks.md'), `${reportFrontmatter('Last run of the sign-in, roles and add-a-shipment browser checks (tools/dev/e2e.ts).', [])}${md}\n`);
console.log(`${results.filter((r) => !r[1]).length} failed of ${results.length}`);
