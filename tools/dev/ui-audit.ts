// Dev tool: screenshots every main page at the given widths and reports sideways scrolling and console errors.
// Read-only: it signs in and opens pages, nothing else. Not part of the test run.
//   pnpm exec tsx tools/dev/ui-audit.ts <outDir> [width...]
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { credentials } from './credentials.ts';

const base = 'http://localhost:3000';
const [out = 'ui-audit', ...ws] = process.argv.slice(2);
const widths = ws.length ? ws.map(Number) : [1920];
const routes = (process.env.ROUTES ?? '/today,/review,/shipments,/shipments/new,/team,/account,/settings,/audit,/help,/mail/unmatched').split(',');
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
for (const w of widths) {
  const ctx = await browser.newContext({ viewport: { width: w, height: w < 500 ? 844 : Math.round(w * 0.5625) } });
  await ctx.addInitScript('window.__name = (f) => f');
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)));
  const c = credentials(process.env.WHO ?? 'owner');
  await page.goto(`${base}/sign-in`);
  await page.fill('input[name=email]', c.email);
  await page.fill('input[name=password]', c.password);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 30_000 });
  for (const r of routes) {
    await page.goto(`${base}${r}`, { waitUntil: 'networkidle' }).catch(() => {});
    await page.waitForTimeout(500);
    for (const e of errors.splice(0)) console.log(`console error on ${r} at ${w}: ${e}`);
    const name = r.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').slice(0, 60) || 'root';
    await page.screenshot({ path: path.join(out, `${name}-${w}.png`), fullPage: process.env.FULL === "1" });
    const o = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (o > 1) {
      // The widest offenders outside scrollable table wrappers.
      const wide = await page.evaluate(() => [...document.querySelectorAll('body *')]
        .filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1 && !e.parentElement?.closest('.table-wrap'))
        .slice(-4).map((e) => `${e.tagName.toLowerCase()}.${String((e as HTMLElement).className).split(' ').join('.')} ${Math.round(e.getBoundingClientRect().width)}px`));
      console.log(`overflow ${o}px on ${r} at ${w}: ${wide.join(' | ')}`);
    }
  }
  await ctx.close();
}
await browser.close();
