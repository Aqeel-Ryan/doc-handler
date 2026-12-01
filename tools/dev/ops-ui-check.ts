// Dev tool: browser checks for the Operations UI round (review layout, map stacking, docked assistant) at desktop / tablet / phone in EN and AR.
//   pnpm exec tsx tools/dev/ops-ui-check.ts [--out dir] [--base http://localhost:3000]
import { chromium } from 'playwright-core';
import { credentials } from './credentials.ts';

const args = process.argv.slice(2);
const arg = (k: string, d: string) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1]! : d);
const base = arg('base', 'http://localhost:3000'), out = arg('out', '/tmp');
const results: string[] = [];
const check = (name: string, ok: boolean, extra = '') => { results.push(`${ok ? 'pass' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`); };

const browser = await chromium.launch({ channel: 'chrome', headless: true });
// sign in once (the sign-in route is rate limited) and reuse the session for every context
const first = await browser.newContext();
const fp = await first.newPage();
{ const c = credentials('owner'); await fp.goto(`${base}/sign-in`); await fp.fill('input[name=email]', c.email); await fp.fill('input[name=password]', c.password); await fp.click('button[type=submit]'); await fp.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 20_000 }); }
const state = await first.storageState();
await first.close();
for (const lang of ['en', 'ar'] as const) {
  for (const [label, w, h] of [['desktop', 1360, 900], ['tablet', 820, 1000], ['phone', 390, 844]] as const) {
    const tag = `${lang}/${label}`;
    const ctx = await browser.newContext({ storageState: state, viewport: { width: w, height: h }, isMobile: w < 500, hasTouch: w < 900 });
    await ctx.addCookies([{ name: 'lang', value: lang, url: base }]);
    const page = await ctx.newPage();
    await page.addInitScript('window.__name = (f) => f;');
    await page.addInitScript("document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = 'nextjs-portal { display: none !important; }'; document.head.appendChild(s); });");
    // 2. review page
    await page.goto(`${base}/review`, { waitUntil: 'load' });
    const link = page.locator('a[href^="/review/"]').first();
    if (await link.count()) {
      await link.click(); await page.waitForURL(/\/review\/[0-9a-f-]{36}/); await page.waitForTimeout(800); await page.waitForTimeout(1200);
      const m = await page.evaluate(() => {
        const q = (s: string) => document.querySelector(s) as HTMLElement | null;
        const top = q('.wb-top')?.getBoundingClientRect();
        const side = q('.workbench-side'); const pdf = q('.pdf-wrap')?.getBoundingClientRect();
        return { docH: document.documentElement.scrollHeight, vh: innerHeight, top: top ? Math.round(top.top) : null, sideScrolls: side ? side.scrollHeight > side.clientHeight + 2 : false, pdfTop: pdf ? Math.round(pdf.top) : null, sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth };
      });
      await page.mouse.move(w - 150, h / 2); await page.mouse.wheel(0, 500); await page.waitForTimeout(300);
      const after = await page.evaluate(() => ({ y: scrollY, topY: Math.round((document.querySelector('.wb-top') as HTMLElement).getBoundingClientRect().top), pdfTop: Math.round((document.querySelector('.pdf-wrap') as HTMLElement).getBoundingClientRect().top), sideScroll: (document.querySelector('.workbench-side') as HTMLElement).scrollTop }));
      if (w > 1200) {
        check(`${tag} review: page itself does not scroll`, m.docH <= m.vh + 2, `doc ${m.docH} vs ${m.vh}`);
        check(`${tag} review: wheel over right column scrolls only it; viewer and header stay`, after.y === 0 && after.topY === m.top && after.pdfTop === m.pdfTop, JSON.stringify(after));
      } else {
        check(`${tag} review: header stays visible while the page scrolls`, after.topY >= -1 && after.topY <= 24, JSON.stringify(after));
      }
      check(`${tag} review: no sideways scroll`, !m.sideways);
      await page.screenshot({ path: `${out}/review-${lang}-${label}.png` });
    } else results.push(`skip  ${tag} review: no document waiting`);

    // 5. map vs assistant launcher
    await page.goto(`${base}/tracking`, { waitUntil: 'load' });
    const map = page.locator('[data-testid=vessel-map]');
    if (await map.count()) {
      await map.scrollIntoViewIfNeeded(); await page.waitForTimeout(1500);
      const fab = await page.locator('[data-testid=aqeel-open]').boundingBox();
      if (fab) {
        const top = await page.evaluate(({ x, y }) => { const e = document.elementFromPoint(x, y) as HTMLElement | null; return !!e?.closest('.aqeel-fab'); }, { x: fab.x + fab.width / 2, y: fab.y + fab.height / 2 });
        check(`${tag} map: the assistant launcher is above the map`, top);
      }
      // drag the viewport so the map sits under the launcher
      await page.evaluate(() => { const m = document.querySelector('[data-testid=vessel-map]') as HTMLElement; m.scrollIntoView({ block: 'end' }); });
      await page.waitForTimeout(500);
      const over = await page.evaluate(() => { const f = document.querySelector('.aqeel-fab')!.getBoundingClientRect(); const m = document.querySelector('[data-testid=vessel-map]')!.getBoundingClientRect(); return f.bottom > m.top && f.top < m.bottom && f.right > m.left && f.left < m.right; });
      const top2 = await page.evaluate(() => { const f = document.querySelector('.aqeel-fab')!.getBoundingClientRect(); const e = document.elementFromPoint(f.x + f.width / 2, f.y + f.height / 2) as HTMLElement; return !!e?.closest('.aqeel-fab'); });
      check(`${tag} map: launcher on top even when over the map (${over ? 'overlapping' : 'not overlapping here'})`, top2);
      await page.screenshot({ path: `${out}/map-${lang}-${label}.png` });
    }

    // 6. docked assistant
    await page.goto(`${base}/tasks`, { waitUntil: 'load' });
    await page.locator('[data-testid=aqeel-open]').click();
    const dock = page.locator('[data-testid=assistant-dock]');
    check(`${tag} assistant: opens`, await dock.isVisible());
    check(`${tag} assistant: input focused`, await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'assistant-input'));
    const b = await dock.boundingBox();
    if (b) {
      const rtl = lang === 'ar';
      if (w >= 700) check(`${tag} assistant: docked ${rtl ? 'bottom-left' : 'bottom-right'}`, rtl ? b.x < 60 : b.x + b.width > w - 60, `x=${Math.round(b.x)} w=${Math.round(b.width)}`);
      else check(`${tag} assistant: full-height sheet on phone`, b.height >= h - 2 && b.width >= w - 2, `${Math.round(b.width)}x${Math.round(b.height)}`);
    }
    await page.waitForTimeout(800);
    const before = await page.locator('[data-testid=assistant-turn]').count();   // earlier questions are loaded as history
    await page.fill('[data-testid=assistant-input]', 'where is JOB-2026-0001?');
    await page.keyboard.press('Enter');
    await page.waitForFunction((n) => document.querySelectorAll('[data-testid=assistant-turn]').length > n, before, { timeout: 20_000 }).catch(() => undefined);
    const after1 = await page.locator('[data-testid=assistant-turn]').count();
    check(`${tag} assistant: answer appears`, after1 === before + 1, `${before} -> ${after1}`);
    // client-side navigation (a link, not a reload): the dock stays open with the same conversation
    await page.evaluate(() => (window as unknown as { next: { router: { push: (u: string) => void } } }).next.router.push('/jobs'));
    await page.waitForURL(/\/jobs/); await page.waitForTimeout(800);
    check(`${tag} assistant: open and unchanged after navigating to another page`, await dock.isVisible() && (await page.locator('[data-testid=assistant-turn]').count()) === after1);
    await page.keyboard.press('Escape');
    check(`${tag} assistant: Escape minimises and returns focus to the launcher`, !(await dock.isVisible()) && await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'aqeel-open'));
    await page.locator('[data-testid=aqeel-open]').click();
    check(`${tag} assistant: reopening keeps the conversation`, (await page.locator('[data-testid=assistant-turn]').count()) === after1);
    await page.screenshot({ path: `${out}/assistant-${lang}-${label}.png` });
    await page.locator('[data-testid=assistant-expand]').click();
    await page.waitForURL(/\/alex/); await page.waitForTimeout(800);
    check(`${tag} assistant: Expand opens the full page with the same conversation`, (await page.locator('[data-testid=alex-turn]').count()) >= 1);
    await ctx.close();
  }
}
await browser.close();
console.log(results.join('\n'));
