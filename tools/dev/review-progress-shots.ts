// Dev tool: screenshots of the first review item at 1360 and 390 px, using the installed Chrome.
//   pnpm exec tsx tools/dev/review-progress-shots.ts --out docs/design/built/review-progress --suffix before [--login owner]
import { chromium } from 'playwright-core';
import { credentials } from './credentials.ts';

const args = process.argv.slice(2);
const arg = (k: string, d: string) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1]! : d);
const base = arg('base', 'http://localhost:3000'), out = arg('out', 'docs/design/built/review-progress'), suffix = arg('suffix', 'after');

const browser = await chromium.launch({ channel: 'chrome', headless: true });
for (const [w, h] of [[1360, 1000], [390, 844]] as const) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: w < 500, hasTouch: w < 500 });
  const page = await ctx.newPage();
  const c = credentials(arg('login', 'owner'));
  await page.goto(`${base}/sign-in`);
  await page.fill('input[name=email]', c.email);
  await page.fill('input[name=password]', c.password);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 20_000 });
  await page.goto(`${base}/review`, { waitUntil: 'networkidle' });
  await page.locator('a[href^="/review/"]').first().click();
  await page.waitForURL(/\/review\/[0-9a-f-]{36}/);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/review-progress-${suffix}-${w}.png` });
  console.log('saved', w);
  if (suffix === 'after') {
    const head = page.locator('.review-head');
    const box0 = await head.boundingBox();
    const y0 = await page.evaluate(() => { window.scrollTo(0, 600); return window.scrollY; });
    await page.waitForTimeout(300);
    const box1 = await head.boundingBox();
    const inView = !!box1 && box1.y >= -1 && box1.y <= 12;
    console.log(`${w}px header sticky while page scrolls ${y0}px: ${inView ? 'pass' : 'FAIL'} (top ${box0?.y} -> ${box1?.y})`);
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    console.log(`${w}px no sideways scroll: ${sideways ? 'FAIL' : 'pass'}`);
    console.log(`${w}px header text: ${(await head.innerText()).replace(/\n+/g, ' | ')}`);
    console.log(`${w}px values panel: ${(await page.locator('.values-head').innerText().catch(() => 'none')).replace(/\n+/g, ' | ')}`);
    if (w > 500) {
      const sc = await page.evaluate(() => { const f = document.querySelector('.fields') as HTMLElement; f.scrollTop = 200; return f.scrollTop; });
      const vh = await page.locator('.values-head').boundingBox(), fb = await page.locator('.fields').boundingBox();
      console.log(`${w}px values header stays at top of the panel (scrolled ${sc}): ${vh && fb && Math.abs(vh.y - fb.y) < 3 ? 'pass' : 'n/a (panel does not scroll)'}`);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${out}/review-progress-${suffix}-${w}.png` });
  }
  if (suffix === 'after') {
    // The same screen for one shipment's items (few enough for one segment each); skip the first so a skipped segment shows.
    await page.goto(`${base}/review`, { waitUntil: 'networkidle' });
    await page.locator('section, article, div', { hasText: arg('seg-shipment', 'MRS-4471') }).filter({ has: page.locator('a[href*="scope=shipment"]') }).last().locator('a[href*="scope=shipment"]').first().click();
    await page.waitForURL(/\/review\/[0-9a-f-]{36}/);
    await page.getByRole('button', { name: 'Skip item' }).click();
    await page.waitForURL(/seen=/);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);
    console.log(`${w}px segmented: ${(await page.locator('.review-head').innerText()).replace(/\n+/g, ' | ')} · ${await page.locator('.seg').count()} segments`);
    await page.screenshot({ path: `${out}/review-progress-after-segments-${w}.png` });
  }
  await ctx.close();
}
await browser.close();
