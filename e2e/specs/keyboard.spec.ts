import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { api, expectDirection, state, type Lang } from '../support';

/**
 * Keyboard-only use (WCAG 2.1.1 keyboard, 2.1.2 no keyboard trap, 2.4.3 focus order, 2.4.7 focus visible), in English and Arabic (right to left), on every module home, Tasks, the
 * File page, the review UI and the public tools. Nothing here uses the mouse: focus is moved with Tab and Shift+Tab, actions are taken with Enter. For each screen the audit
 *   - collects every control a person can see and use (links, buttons, fields, anything with a tabindex),
 *   - tabs through the page from the top and checks that EVERY one of them gets focus (all actions reachable), that focus never gets stuck in a small loop (no trap), that Shift+Tab
 *     comes back out of wherever Tab went, that no element forces a tab order with a positive tabindex, that focus runs in reading order inside a row (left to right; right to left in Arabic),
 *   - and checks that the focused element is visibly marked (an outline, or a shadow, that is not transparent).
 * It does NOT replace a screen-reader pass (docs/records/WCAG-AUDIT.md says what is left for a person). Failures are written to e2e/.results/keyboard-<lang>.json.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MODULES = ['inbox', 'documents', 'bookings', 'quotes', 'customs', 'tracking', 'invoices', 'insights'];
const PUBLIC = ['/tools', '/tools/incoterms', '/tools/demurrage', '/tools/consignment-note', '/tools/roi'];
interface Stop { sel: string; top: number; left: number; right: number; visible: boolean; focusMarked: boolean; tabindex: number | null; label: string; row: string | null; href: string | null }
type Finding = { screen: string; problem: string };
const found: Finding[] = [];

/** Every control that should be reachable: visible, enabled, not inert, and not deliberately taken out of the tab order. */
async function tabbables(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const SEL = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex], [contenteditable=true]';
    const out: string[] = [];
    document.querySelectorAll<HTMLElement>(SEL).forEach((el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-hidden') === 'true' || el.closest('[inert],[hidden],[aria-hidden=true]')) return;
      if (cs.visibility === 'hidden' || cs.display === 'none' || r.width === 0 || r.height === 0) return;
      if (el.tagName === 'SUMMARY' ? !!el.parentElement?.parentElement?.closest('details:not([open])') : (el.closest('details:not([open])') && !el.matches('details:not([open]) > summary'))) return; // inside a closed disclosure: opened with Enter on its summary (tested below)
      if (el.tabIndex < 0) return; // taken out of the tab order on purpose (a roving tabindex, a programmatic focus target)
      if (el instanceof HTMLInputElement && el.type === 'file' && cs.opacity === '0') return; // a hidden file input behind a visible button
      if (el instanceof HTMLInputElement && el.type === 'radio' && !el.checked && document.querySelector(`input[type=radio][name="${el.name}"]:checked`)) return; // a radio group is one stop
      el.setAttribute('data-kb', String(out.length));
      out.push(`[data-kb="${out.length}"]`);
    });
    return out;
  });
}

const stopOf = (page: Page): Promise<Stop | null> => page.evaluate(() => {
  const el = document.activeElement as HTMLElement | null;
  if (!el || el === document.body || el === document.documentElement) return null;
  const cs = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 && !/rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0\s*\)|transparent/.test(cs.outlineColor);
  const shadow = cs.boxShadow !== 'none' && !/rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0\s*\)/.test(cs.boxShadow.split(' ')[0] ?? '');
  const label = (el.getAttribute('aria-label') || el.textContent || (el as HTMLInputElement).placeholder || el.getAttribute('name') || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 50);
  // A control the browser draws itself inside a field (the calendar button of a date field) takes focus without the field matching :focus; the browser marks it.
  const internal = !el.matches(':focus');
  const p = el.parentElement;
  const pd = p ? getComputedStyle(p).display : '';
  if (p && !p.hasAttribute('data-kbrow')) p.setAttribute('data-kbrow', String(Math.random()).slice(2));
  return { sel: el.getAttribute('data-kb') ?? '', top: r.top + scrollY, left: r.left, right: r.right, visible: r.width > 0 && r.height > 0, focusMarked: internal || outline || shadow, tabindex: el.getAttribute('tabindex') === null ? null : Number(el.getAttribute('tabindex')), label, row: p && /flex|grid/.test(pd) ? p.getAttribute('data-kbrow') : null, href: el.getAttribute('href') };
});

async function audit(page: Page, screen: string, lang: Lang, opts: { skipLink?: boolean } = {}) {
  const problems: string[] = [];
  await page.locator('h1, h2, form, main').first().waitFor({ timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(400); // client components settle
  await expectDirection(page, lang);
  const want = await tabbables(page);
  await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0); });
  const seen = new Map<string, Stop>();
  let sameRun = 0;
  const order: Stop[] = [];
  let loops = 0;
  const limit = Math.min(want.length + 25, 400);
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(40); // a script that pulls focus back (a trap) has done so by now
    const s = await stopOf(page);
    if (!s) break; // focus left the page (to the browser's own controls): the end of the page
    if (s.tabindex !== null && s.tabindex > 0) problems.push(`positive tabindex ${s.tabindex} on “${s.label}”: it forces the tab order`);
    // The segments of a date or time field, and a group of radio buttons, are several Tab stops on ONE element: a repeat right after itself is not a loop. Coming back to an element after others is.
    if (s.sel && seen.has(s.sel) && order[order.length - 1]?.sel !== s.sel) { loops++; if (loops > 2) break; } else if (s.sel) seen.set(s.sel, s);
    if (!s.visible) problems.push(`focus went to an element with no size: “${s.label}”`);
    else if (!s.focusMarked) problems.push(`no visible focus mark on “${s.label}”`);
    if (order[order.length - 1]?.sel === s.sel && s.sel) {
      // another segment of the same field (a date has up to four); far more than that and focus is stuck on one control
      if (++sameRun > 6) { problems.push(`keyboard trap: Tab cannot leave “${s.label}”`); break; }
      continue;
    }
    sameRun = 0;
    order.push(s);
  }
  // the first stop of a page with a menu or a sidebar is a "skip to content" link that really moves focus into the page
  if (opts.skipLink) {
    const first = order[0];
    if (!first || !first.href?.startsWith('#')) problems.push('the first Tab stop is not a skip link');
    else {
      // In Chrome Enter on a skip link moves the sequential-focus starting point to its target: the NEXT Tab lands inside the content. The link is focused directly (the earlier steps
      // of this audit left the focus starting point mid-page, so Tab would not start at the top).
      await page.waitForTimeout(500);
      await page.locator(`[data-kb="${first.sel}"]`).focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Tab');
      const inMain = await page.evaluate(() => { const a = document.activeElement as HTMLElement | null; return !!a && !!a.closest('main, #main, [id=content]'); });
      const where = await page.evaluate(() => { const a = document.activeElement as HTMLElement | null; return a ? `${a.tagName}${a.id ? '#' + a.id : ''} “${(a.textContent || '').trim().slice(0, 30)}” in ${a.closest('nav,header,aside,main,footer')?.tagName ?? 'no landmark'}` : 'nothing'; });
      const mainHasControls = await page.evaluate(() => !!document.querySelector('main a[href], main button:not([disabled]), main input:not([type=hidden]), main select, main textarea, main summary'));
      if (!inMain && mainHasControls) problems.push(`the skip link does not move focus to the content (focus is on ${where})`);
    }
  }
  // all actions reachable
  const reached = new Set(order.map((s) => s.sel));
  const missing = await page.evaluate(([sels, got]) => (sels as string[]).filter((q) => !(got as string[]).includes(q.match(/"(\d+)"/)![1]!)).map((q) => { const el = document.querySelector<HTMLElement>(q); return el ? (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 50) : q; }), [want, [...reached]] as const);
  for (const m of missing) problems.push(`not reachable with the keyboard: “${m}”`);
  // no trap: after the last stop, focus either left the page or came back round; it must not have been stuck in a loop that skipped controls
  if (loops > 2 && missing.length) problems.push(`keyboard trap: focus kept cycling over ${seen.size} controls and never reached ${missing.length} others`);
  // reading order inside a flex or grid row: left to right in English, right to left in Arabic (a run of inline links in a paragraph follows the script of its text, which is the browser's bidi rule, not ours)
  for (let i = 1; i < order.length; i++) {
    const a = order[i - 1]!, b = order[i]!;
    if (a.row && a.row === b.row && Math.abs(a.top - b.top) < 6 && (lang === 'ar' ? b.right > a.right + 4 : b.left < a.left - 4) && Math.abs(b.left - a.left) > 40) problems.push(`focus order runs against the reading direction between “${a.label}” and “${b.label}”`);
  }
  // Shift+Tab goes back the way Tab went: from a stop in the middle of the page, one step back is the stop before it
  if (order.length >= 6) {
    const mid = order[Math.floor(order.length / 2)]!, before = order[Math.floor(order.length / 2) - 1]!;
    if (mid.sel && before.sel && mid.sel !== before.sel) {
      await page.locator(`[data-kb="${mid.sel}"]`).focus();
      await page.keyboard.press('Shift+Tab');
      const back = await stopOf(page);
      if (!back || back.sel !== before.sel) problems.push(`Shift+Tab from “${mid.label}” went to “${back?.label ?? 'nowhere'}”, not “${before.label}”`);
    }
  }
  // Disclosures (details/summary): the summary is a Tab stop, Enter opens it, and the next Tab enters it.
  const closed = await page.locator('details > summary').evaluateAll((els) => els.map((e, i) => { e.setAttribute('data-kbsum', String(i)); return (e.parentElement as HTMLDetailsElement).open ? -1 : i; }).filter((i) => i >= 0));
  for (const d of closed) {
    const sum = page.locator(`summary[data-kbsum="${d}"]`);
    if (!(await sum.isVisible())) continue;
    const label = ((await sum.textContent()) ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
    await sum.focus();
    await page.keyboard.press('Enter');
    const open = await sum.evaluate((e) => (e.parentElement as HTMLDetailsElement).open);
    if (!open) { problems.push(`Enter does not open “${label}”`); continue; }
    const inside = await sum.evaluate((e) => !![...e.parentElement!.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea')].find((x) => x.tabIndex >= 0 && x.getBoundingClientRect().width > 0));
    if (inside) { await page.keyboard.press('Tab'); const into = await sum.evaluate((e) => e.parentElement!.contains(document.activeElement) && document.activeElement !== e); if (!into) problems.push(`Tab does not enter the opened “${label}”`); }
    await sum.focus();
    await page.keyboard.press('Enter');
    if (await sum.evaluate((e) => (e.parentElement as HTMLDetailsElement).open)) problems.push(`Enter does not close “${label}” again`);
  }
  await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0); });
  for (const p of [...new Set(problems)]) found.push({ screen, problem: p });
  return { stops: order.length, wanted: want.length };
}

// eslint-disable-next-line no-empty-pattern -- Playwright reads the fixtures from the destructuring pattern of the first argument
test.afterAll(({}, info) => {
  const l = info.project.name;
  fs.mkdirSync(path.join(root, 'e2e/.results'), { recursive: true });
  fs.writeFileSync(path.join(root, `e2e/.results/keyboard-${l}.json`), JSON.stringify(found, null, 1));
});

for (const m of MODULES) {
  test(`keyboard only: the ${m} home`, async ({ page }, info) => {
    const l = info.project.name as Lang;
    await page.goto(`/modules/${m}`, { waitUntil: 'load' });
    const r = await audit(page, `/modules/${m}`, l, { skipLink: true });
    expect(r.stops, 'something on the page can be focused').toBeGreaterThan(3);
    expect(found.filter((f) => f.screen === `/modules/${m}`).map((f) => f.problem)).toEqual([]);
    // the main action is taken with the keyboard alone: focus it, press Enter, a page opens
    const primary = page.locator('.page-head a.button.primary, .page-head a[class*=primary]').first();
    if (await primary.count()) {
      const href = await primary.getAttribute('href');
      await primary.focus();
      await page.keyboard.press('Enter');
      await page.waitForURL((u) => u.pathname + u.search === href || u.pathname === href, { timeout: 15_000 });
    }
  });
}

test('the audit itself: a page with a trap, a missing focus mark and a forced tab order is reported', async ({ page }, info) => {
  const l = info.project.name as Lang;
  await page.setContent(`<!doctype html><html lang="${l}" dir="${l === 'ar' ? 'rtl' : 'ltr'}"><body><main><h1>Broken on purpose</h1>
    <button id="nofocus" style="outline:none;box-shadow:none">no ring</button><button tabindex="3">forced order</button><a href="#x">fine</a><button id="trap">trap</button><button id="after">after the trap</button>
    <script>const t = document.getElementById('trap'); t.addEventListener('blur', () => setTimeout(() => t.focus(), 0));</script></main></body></html>`);
  await audit(page, 'self-test', l);
  const mine = found.filter((f) => f.screen === 'self-test').map((f) => f.problem);
  found.splice(0, found.length, ...found.filter((f) => f.screen !== 'self-test'));
  expect(mine.join(' | ')).toMatch(/no visible focus mark on “no ring”/);
  expect(mine.join(' | ')).toMatch(/positive tabindex 3/);
  expect(mine.join(' | ')).toMatch(/keyboard trap: Tab cannot leave “trap”/);
});

test('keyboard only: Tasks', async ({ page }, info) => {
  const l = info.project.name as Lang;
  await page.goto('/tasks', { waitUntil: 'load' });
  const r = await audit(page, '/tasks', l, { skipLink: true });
  expect(r.stops).toBeGreaterThan(3);
  expect(found.filter((f) => f.screen === '/tasks').map((f) => f.problem)).toEqual([]);
});

test('keyboard only: the File page (a shipment with its documents)', async ({ page }, info) => {
  const l = info.project.name as Lang;
  await page.goto(`/shipments/${state().sx[l].shipment}`, { waitUntil: 'load' });
  const r = await audit(page, '/shipments/:id', l, { skipLink: true });
  expect(r.stops).toBeGreaterThan(3);
  expect(found.filter((f) => f.screen === '/shipments/:id').map((f) => f.problem)).toEqual([]);
});

test('keyboard only: the review UI (the list, and a document with its fields)', async ({ page }, info) => {
  const l = info.project.name as Lang;
  const made = await api(page, 'POST', '/shipments', { reference: `KB-${l}-${Date.now()}` });
  expect(made.status).toBeLessThan(300);
  const sid = made.body.id as string;
  await page.goto(`/shipments/${sid}`);
  await page.setInputFiles('input[type=file][multiple]', path.join(root, 'test-corpus-synthetic/shipments/MRS-4471_ABC/MRS-4471_04_commercial_invoice.pdf'));
  let docId = '';
  await expect(async () => {
    const f = (await api(page, 'GET', `/shipments/${sid}`)).body as { documents: Array<{ id: string }> };
    expect(f.documents.length).toBeGreaterThan(0);
    docId = f.documents[0]!.id;
    const rv = (await api(page, 'GET', `/documents/${docId}/review`)).body as { fields: Array<{ value_raw: string | null }> };
    expect(rv.fields.filter((x) => x.value_raw).length).toBeGreaterThan(3);
  }).toPass({ timeout: 80_000 });
  for (const p of ['/review', `/review/${docId}`]) {
    await page.goto(p, { waitUntil: 'load' });
    const r = await audit(page, p.replace(docId, ':id'), l, { skipLink: true });
    expect(r.stops, p).toBeGreaterThan(2);
    expect(found.filter((f) => f.screen === p.replace(docId, ':id')).map((f) => f.problem), p).toEqual([]);
  }
});

test.describe('public tools (no sign-in)', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  for (const p of PUBLIC) {
    test(`keyboard only: ${p}`, async ({ page }, info) => {
      const l = info.project.name as Lang;
      await page.context().addCookies([{ name: 'lang', value: l, url: process.env.WEB_ORIGIN ?? 'http://127.0.0.1:3100' }]);
      await page.goto(p, { waitUntil: 'load' });
      const r = await audit(page, p, l);
      expect(r.stops).toBeGreaterThan(1);
      expect(found.filter((f) => f.screen === p).map((f) => f.problem)).toEqual([]);
    });
  }
});
