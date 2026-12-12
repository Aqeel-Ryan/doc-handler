import fs from 'node:fs';
import { expect, test, asPerson } from './roles';
import type { Page } from '@playwright/test';
import type { Who } from './support';

// UI TOUR (owner, 13 Dec 2026): every page each account type can open, screenshotted, with the obvious layout faults found by the browser itself (sideways overflow, boxes past the window's edge, clipped text,
// console errors, failed requests). Not part of the normal run: UI_TOUR=1 pnpm test:browser -- ui-tour.spec.ts --project=en. Writes e2e/.results/tour/*.png and report.json.
test.skip(!process.env.UI_TOUR, 'run on request: UI_TOUR=1');
const OUT = 'e2e/.results/tour';
const slug = (p: string) => p.replace(/^\//, '').replace(/[^a-z0-9]+/gi, '-').replace(/-$/, '') || 'home';

async function faults(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > vw + 1) out.push(`sideways scroll: page is ${document.documentElement.scrollWidth}px wide in a ${vw}px window`);
    const seen = new Set<string>();
    const name = (e: Element) => `${e.tagName.toLowerCase()}${(e as HTMLElement).dataset.testid ? `[${(e as HTMLElement).dataset.testid}]` : (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : '')}`;
    for (const e of document.querySelectorAll('main *, .side-col *')) {
      const el = e as HTMLElement; const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || !el.getClientRects().length) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right > vw + 2 && !el.closest('[style*="position: fixed"], .aqeel-fab, .assist-dock') && cs.position !== 'fixed') { const k = 'past:' + name(el); if (!seen.has(k)) { seen.add(k); out.push(`${name(el)} reaches ${Math.round(r.right)}px in a ${vw}px window`); } }
      if ((cs.overflowX === 'hidden' || cs.overflowX === 'clip') && el.scrollWidth > el.clientWidth + 2 && cs.textOverflow !== 'ellipsis' && el.clientWidth > 0 && el.children.length === 0) { const k = 'clip:' + name(el); if (!seen.has(k)) { seen.add(k); out.push(`${name(el)} clips its text (${el.scrollWidth} in ${el.clientWidth}px): "${(el.textContent ?? '').slice(0, 40)}"`); } }
    }
    return out.slice(0, 12);
  });
}

for (const who of ['sara', 'owner', 'admin', 'mina'] as Who[]) {
  test(`tour as ${who}`, async ({ browser }, info) => {
    test.setTimeout(240_000);
    const { ctx, page } = await asPerson(browser, who, info);
    const errors: string[] = []; const bad: string[] = [];
    page.on('pageerror', (e) => errors.push(`page error: ${e.message.slice(0, 160)}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(`console: ${m.text().slice(0, 160)}`); });
    page.on('response', (r) => { if (r.status() >= 400 && !/\/_next\/|favicon/.test(r.url())) bad.push(`${r.status()} ${new URL(r.url()).pathname}`); });
    fs.mkdirSync(OUT, { recursive: true });
    await page.goto('/');
    await page.waitForLoadState('load');
    await page.waitForTimeout(1500);
    for (const g of await page.locator('.side-group:not([data-open]) > button, .side-group:not([data-open]) .side-group-btn').all()) await g.click({ timeout: 1500 }).catch(() => null);
    const hrefs = [...new Set(await page.locator('.side-col a[href^="/"]').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).getAttribute('href')!).filter((h) => !/sign-out|^\/api|^\/operator/.test(h))))];
    for (const extra of ['/account', '/rfqs/new', '/alerts']) if (!hrefs.includes(extra)) hrefs.push(extra);
    const report: Record<string, string[]> = {};
    for (const href of hrefs) {
      errors.length = 0; bad.length = 0;
      await page.goto(href).catch(() => null);
      await page.waitForLoadState('load').catch(() => null);
      await page.waitForTimeout(1500);
      const f = await faults(page);
      await page.screenshot({ path: `${OUT}/${who}--${slug(href)}.png`, fullPage: false });
      report[href] = [...f, ...errors.slice(0, 3), ...bad.slice(0, 3).map((b) => `request failed: ${b}`)];
    }
    // the same pages in a phone-width window: only the faults
    await page.setViewportSize({ width: 390, height: 800 });
    for (const href of hrefs) {
      await page.goto(href).catch(() => null);
      await page.waitForLoadState('load').catch(() => null);
      await page.waitForTimeout(800);
      const f = await faults(page);
      if (f.length) report[`${href} @390`] = f;
    }
    fs.writeFileSync(`${OUT}/report-${who}.json`, JSON.stringify(report, null, 1));
    await ctx.close();
    expect(true).toBe(true);
  });
}
