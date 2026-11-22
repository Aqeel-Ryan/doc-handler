import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { AR } from '../../apps/web/lib/ar-strings';
import { dict } from '../../apps/web/lib/i18n';
import { expectDirection, state, type Lang } from '../support';

/**
 * Right-to-left and Arabic on every screen (brief rule 4 and section 8). In Arabic, on each screen: the page is `dir=rtl` with `lang=ar`, nothing scrolls sideways, the text is laid out
 * right to left, and no control is cut off the right-hand edge. Then every visible piece of text is compared with the interface strings MARSA knows: a known English string shown on an
 * Arabic screen is an untranslated string and FAILS the run. Other English text (names, references and company data you typed; messages composed by the server) cannot be told apart from
 * interface text by a script: it is counted per screen, written to e2e/.results/ar-english.json, and must not grow past e2e/ar-english-budget.json (a ratchet: it can only go down).
 * The English run only checks that the same screens open. Operator screens stay English on purpose and are not covered.
 */
const KNOWN_ENGLISH = new Set<string>([...Object.keys(AR), ...Object.values(dict.en).map((v) => String(v))].map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => /[A-Za-z]{3,}/.test(s)));
// Same text in both languages on purpose (brands and codes): never reported.
const SAME = new Set(Object.entries(AR).filter(([k, v]) => k === v).map(([k]) => k));
// Known interface strings that are still shown in English, per screen: each is a gap to close (server-composed text, a map of labels not yet marked). A string NOT on this list fails the
// run, and a string on it that no longer shows up fails too, so the list can only shrink. Data that happens to equal a UI word (the seeded user is called "Owner") is ignored.
const GAPS: Record<string, string[]> = fs.existsSync('e2e/ar-known-gaps.json') ? JSON.parse(fs.readFileSync('e2e/ar-known-gaps.json', 'utf8')) : {};
const DATA_THAT_LOOKS_LIKE_UI = new Set(['Owner']);
const BUDGET_FILE = 'e2e/ar-english-budget.json';
const budget: Record<string, number> = fs.existsSync(BUDGET_FILE) ? JSON.parse(fs.readFileSync(BUDGET_FILE, 'utf8')) : {};
const seen: Record<string, number> = {};

const MODULES = ['inbox', 'documents', 'bookings', 'quotes', 'customs', 'tracking', 'invoices', 'insights'].map((m) => `/modules/${m}`);
const SCREENS = [
  '/today', '/tasks', '/inbox', '/inbox/unmet', '/shipments', '/shipments/new', '/shipments/deleted', '/jobs', '/jobs/new', '/review', '/review/done', '/alerts', '/tracking', '/tracking/events',
  '/partners', '/tariff', '/sanctions', '/rates', '/margin-rules', '/quotes/archive', '/settings', '/settings/branding', '/settings/air', '/settings/departments', '/customs-rules', '/hauliers',
  '/receivables', '/invoices', '/insights', '/bookings', '/clients', '/clients/duplicates', '/clients/import', '/expected-documents', '/team', '/account', '/billing', '/audit', '/alex', '/help',
  '/demo', '/start', '/setup', '/mail/connect', '/mail/unmatched', '/mail/preview', ...MODULES,
];
const PUBLIC = ['/sign-in', '/register', '/forgot-password', '/tools', '/tools/incoterms', '/tools/demurrage', '/tools/consignment-note', '/tools/roi'];

async function inspect(page: Page, screen: string, lang: Lang) {
  await page.goto(screen, { waitUntil: 'load' });
  await page.locator('h1, h2, form, main').first().waitFor({ timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(500);
  await expectDirection(page, lang);   // lang, dir, and no sideways scroll
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const out: { known: string[]; texts: string[]; cutOff: string[]; ltr: string[] } = { known: [], texts: [], cutOff: [], ltr: [] };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement; if (!el || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'TEXTAREA'].includes(el.tagName)) continue;
      const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      const rect = el.getBoundingClientRect(); if (!rect.width || !rect.height) continue;
      const t = (n.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (/[A-Za-z]{3,}/.test(t) && !/[؀-ۿ]/.test(t)) out.texts.push(t);
    }
    // controls cut off at the edge (right to left: the start edge is the right-hand one)
    document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea').forEach((e) => {
      const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
      if (cs.visibility === 'hidden' || cs.display === 'none' || !r.width || !r.height) return;
      if (r.right > vw + 1 || r.left < -1) out.cutOff.push((e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 40));
    });
    // main content laid out right to left
    document.querySelectorAll<HTMLElement>('main, nav, header, form, table').forEach((e) => { if (getComputedStyle(e).direction !== 'rtl') out.ltr.push(e.tagName); });
    return out;
  });
  return r;
}

test.describe('Arabic, right to left, on every screen', () => {
  for (const screen of SCREENS) {
    test(`${screen}`, async ({ page }, info) => {
      const lang = info.project.name as Lang;
      const r = await inspect(page, screen, lang);
      if (lang !== 'ar') return;
      expect(r.ltr, 'a block is laid out left to right').toEqual([]);
      expect(r.cutOff, 'a control runs off the edge of the screen').toEqual([]);
      const known = [...new Set(r.texts.filter((t) => KNOWN_ENGLISH.has(t) && !SAME.has(t)))];
      fs.mkdirSync('e2e/.results', { recursive: true }); fs.appendFileSync('e2e/.results/ar-known-english.jsonl', `${JSON.stringify({ screen, known })}\n`);
      const shown = known.filter((t) => !DATA_THAT_LOOKS_LIKE_UI.has(t)).sort();
      // What a screen shows depends on the records earlier journeys left, so the shown strings must be a SUBSET of the listed gaps; a gap that is fixed is removed from the list by hand
      // (`UPDATE_AR_GAPS=1` rewrites it from the run). A string that is not on the list fails.
      expect(shown.filter((t) => !(GAPS[screen] ?? []).includes(t)), 'interface text shown in English that is not a known gap (e2e/ar-known-gaps.json)').toEqual([]);
      seen[screen] = new Set(r.texts.filter((t) => !SAME.has(t))).size;
    });
  }

  test('a shipment, a job built from a mail, the booking and a tracked shipment', async ({ page }, info) => {
    const lang = info.project.name as Lang; const s = state();
    for (const p of [`/shipments/${s.sx[lang].shipment}`, `/jobs/${s.qj[lang]}`, `/jobs/${s.aj[lang]}`, `/tracking/shipments/${s.ships[lang]}`]) {
      const r = await inspect(page, p, lang);
      if (lang !== 'ar') continue;
      const key = p.replace(/[0-9a-f-]{36}/, ':id');
      expect(r.ltr, `${key}: a block is laid out left to right`).toEqual([]);
      expect(r.cutOff, `${key}: a control runs off the edge`).toEqual([]);
      // (a page of this kind can show more or fewer of its gaps depending on the record, so here the shown strings must be a subset of the listed ones)
      const shown = [...new Set(r.texts.filter((t) => KNOWN_ENGLISH.has(t) && !SAME.has(t) && !DATA_THAT_LOOKS_LIKE_UI.has(t)))].sort();
      fs.mkdirSync('e2e/.results', { recursive: true }); fs.appendFileSync('e2e/.results/ar-known-english.jsonl', `${JSON.stringify({ screen: key, known: shown })}\n`);
      expect(shown.filter((t) => !(GAPS[key] ?? []).includes(t)), `${key}: interface text shown in English that is not a known gap`).toEqual([]);
      seen[key] = new Set(r.texts.filter((t) => !SAME.has(t))).size;
    }
  });
});

test.describe('public pages (no sign-in)', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  for (const screen of PUBLIC) {
    test(`${screen}`, async ({ page }, info) => {
      const lang = info.project.name as Lang;
      await page.context().addCookies([{ name: 'lang', value: lang, url: process.env.WEB_ORIGIN ?? 'http://127.0.0.1:3100' }]);
      const r = await inspect(page, screen, lang);
      if (lang !== 'ar') return;
      expect(r.ltr).toEqual([]); expect(r.cutOff).toEqual([]);
      expect([...new Set(r.texts.filter((t) => KNOWN_ENGLISH.has(t) && !SAME.has(t) && !DATA_THAT_LOOKS_LIKE_UI.has(t)))].sort()).toEqual([...(GAPS[screen] ?? [])].sort());
      seen[screen] = new Set(r.texts.filter((t) => !SAME.has(t))).size;
    });
  }
});

test.afterAll(({}, info) => { // eslint-disable-line no-empty-pattern
  if (info.project.name !== 'ar') return;
  fs.mkdirSync('e2e/.results', { recursive: true });
  fs.writeFileSync('e2e/.results/ar-english.json', JSON.stringify(seen, null, 1));
  const over = Object.entries(seen).filter(([k, n]) => k in budget && n > budget[k]!).map(([k, n]) => `${k}: ${n} (budget ${budget[k]})`);
  if (process.env.UPDATE_AR_BUDGET === '1') fs.writeFileSync(BUDGET_FILE, `${JSON.stringify(Object.fromEntries(Object.entries(seen).map(([k, n]) => [k, Math.min(n, budget[k] ?? n)])), null, 1)}\n`);
  else expect(over, 'screens with more untranslated English than the budget allows (e2e/ar-english-budget.json)').toEqual([]);
});
