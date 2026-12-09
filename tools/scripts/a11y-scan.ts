/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
// ACCESSIBILITY SCAN (round 5.4; test only). axe-core is not installed (and nothing may be installed), so this is a small scan of the same kinds of rule, run in Chrome on every main screen of the
// e2e stack: names for buttons, links, fields, images, dialogs and tables; roles on clickable things; landmarks; the page language; headings; live regions for notices; duplicate ids; and the
// WCAG AA contrast of every piece of text against the colour behind it (4.5, or 3 for large text) and of the border of fields (3, WCAG 1.4.11).
//   E2E_API_PORT=4330 E2E_WEB_PORT=3330 pnpm exec tsx tools/scripts/a11y-scan.ts [en|ar] > scan.json
import fs from 'node:fs';
import { chromium, type Page } from '@playwright/test';

const web = `http://127.0.0.1:${process.env.E2E_WEB_PORT ?? 3110}`;
const lang = (process.argv[2] ?? 'en') as 'en' | 'ar';
const PEOPLE = {
  sara: ['sara@e2e.test', 'e2e-coordinator-password-1'], owner: ['owner@e2e.test', 'e2e-owner-password-1'], admin: ['admin@e2e.test', 'e2e-admin-password-1'], mina: ['mina@e2e.test', 'e2e-manager-password-1'],
} as const;
type Who = keyof typeof PEOPLE;
const SCREENS: Array<[Who, string]> = [
  ['sara', '/inbox'], ['sara', '/inbox?smart=needs_me'], ['sara', '/rfqs'], ['sara', '/rfqs/new'], ['sara', '/customers'], ['sara', '/partners'], ['sara', '/freight-partners'], ['sara', '/alerts'], ['sara', '/archive'],
  ['sara', '/mailboxes'], ['sara', '/account'], ['sara', '/account/choices'], ['sara', '/account/footer'], ['sara', '/account/lcl-digest'], ['sara', '/rate-sheets'], ['sara', '/exchange-rates'], ['sara', '/destination-tariff'],
  ['owner', '/reports'], ['owner', '/policy'], ['owner', '/margin-rules'], ['owner', '/audit'], ['owner', '/settings'], ['owner', '/settings/email-templates'], ['owner', '/settings/learning'], ['owner', '/settings/protection'], ['owner', '/settings/sanctions'],
  ['admin', '/team'], ['mina', '/approvals'],
];

/** Runs in the page: the findings for the whole document (an array of {rule, where, what}). */
const SCAN = () => {
  const out: Array<{ rule: string; where: string; what: string }> = [];
  const hex = (c: string) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1]!.split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0]!, g: p[1]!, b: p[2]!, a: p[3] ?? 1 }; };
  const lum = (c: { r: number; g: number; b: number }) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const over = (top: { r: number; g: number; b: number; a: number }, under: { r: number; g: number; b: number }) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a) });
  const visible = (e: Element) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !(e.closest('[aria-hidden="true"]')) && !e.closest('.visually-hidden'); };
  const where = (e: Element) => { const t = e.getAttribute('data-testid'); return `${e.tagName.toLowerCase()}${t ? `[${t}]` : e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : ''}`; };
  const textOf = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ').trim();
  const nameOf = (e: Element): string => {
    const lb = e.getAttribute('aria-labelledby');
    if (lb) return lb.split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim();
    const al = e.getAttribute('aria-label'); if (al?.trim()) return al.trim();
    if (e instanceof HTMLInputElement || e instanceof HTMLSelectElement || e instanceof HTMLTextAreaElement) {
      const l = [...(e.labels ?? [])].map((x) => x.textContent ?? '').join(' ').trim(); if (l) return l;
      if (e instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(e.type)) return e.value;
    }
    const img = e.querySelector('img[alt]:not([alt=""])'); if (img) return img.getAttribute('alt')!;
    const t = textOf(e); if (t) return t;
    return (e.getAttribute('title') ?? '').trim();
  };
  // names
  for (const e of document.querySelectorAll('button, a[href], [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=switch], [role=option], summary')) {
    if (!visible(e) && !(e instanceof HTMLElement && e.matches('.mail-row'))) continue;
    if (!nameOf(e)) out.push({ rule: 'name', where: where(e), what: `${e.tagName.toLowerCase()} has no accessible name` });
  }
  for (const e of document.querySelectorAll('input:not([type=hidden]), select, textarea')) {
    if (!visible(e) && !(e instanceof HTMLInputElement && ['checkbox', 'radio'].includes(e.type))) continue;
    if (!nameOf(e)) out.push({ rule: 'field-name', where: where(e) + `[name=${e.getAttribute('name')}]`, what: 'field has no label or aria-label' });
  }
  for (const e of document.querySelectorAll('img')) if (!e.hasAttribute('alt') && !e.closest('[aria-hidden="true"]')) out.push({ rule: 'img-alt', where: where(e), what: 'img without alt' });
  for (const e of document.querySelectorAll('svg')) if (visible(e) && !e.closest('[aria-hidden="true"]') && e.getAttribute('aria-hidden') !== 'true' && !e.getAttribute('aria-label') && !e.querySelector('title') && !e.getAttribute('role')) out.push({ rule: 'svg', where: where(e.parentElement ?? e), what: 'svg is neither hidden nor named' });
  // roles
  for (const e of document.querySelectorAll('[onclick], [role=button]:not(button)')) {
    if (e.tagName === 'BUTTON' || e.tagName === 'A') continue;
    const ti = e.getAttribute('tabindex');
    if (ti === null && !(e as HTMLElement).isContentEditable) out.push({ rule: 'keyboard', where: where(e), what: 'custom control is not focusable (no tabindex)' });
  }
  for (const e of document.querySelectorAll('[role=button]')) if (e.tagName !== 'BUTTON' && e.getAttribute('tabindex') === null) out.push({ rule: 'keyboard', where: where(e), what: 'role=button without tabindex' });
  // tables
  for (const t of document.querySelectorAll('table')) {
    if (!visible(t)) continue;
    if (!t.querySelector('th')) out.push({ rule: 'table', where: where(t), what: 'table without header cells' });
    else if (![...t.querySelectorAll('th')].every((h) => h.getAttribute('scope') || h.closest('thead'))) out.push({ rule: 'table', where: where(t), what: 'header cells without scope or thead' });
    if (!t.querySelector('caption') && !t.getAttribute('aria-label') && !t.getAttribute('aria-labelledby')) out.push({ rule: 'table-name', where: where(t), what: 'table has no caption or name' });
  }
  // dialogs
  for (const d of document.querySelectorAll('dialog[open], [role=dialog], [role=alertdialog]')) {
    if (!nameOf(d) || !(d.getAttribute('aria-label') || d.getAttribute('aria-labelledby'))) out.push({ rule: 'dialog', where: where(d), what: 'dialog has no aria-label or aria-labelledby' });
  }
  // landmarks, language, headings
  if (!document.documentElement.lang) out.push({ rule: 'lang', where: 'html', what: 'no lang' });
  if (document.querySelectorAll('main, [role=main]').length !== 1) out.push({ rule: 'landmark', where: 'main', what: `${document.querySelectorAll('main, [role=main]').length} main landmarks` });
  const navs = [...document.querySelectorAll('nav, [role=navigation]')];
  if (navs.length > 1) for (const n of navs) if (!n.getAttribute('aria-label') && !n.getAttribute('aria-labelledby')) out.push({ rule: 'landmark', where: where(n), what: 'several nav landmarks and this one has no name' });
  if (!document.title.trim()) out.push({ rule: 'title', where: 'head', what: 'no page title' });
  if (!document.querySelector('h1')) out.push({ rule: 'heading', where: 'page', what: 'no h1' });
  let prev = 0;
  for (const h of document.querySelectorAll('h1, h2, h3, h4, h5, h6')) { if (!visible(h)) continue; const n = Number(h.tagName[1]); if (prev && n > prev + 1) out.push({ rule: 'heading', where: where(h), what: `heading level jumps from h${prev} to h${n}` }); prev = n; }
  // live regions: a visible notice with an error or status look must be announced
  for (const e of document.querySelectorAll('.error, .notice, .toast, [data-testid$="-error"], [data-testid$="error"], .alert-msg, .form-error')) {
    if (!visible(e) || !textOf(e)) continue;
    if (!e.closest('[role=alert], [role=status], [aria-live]')) out.push({ rule: 'live', where: where(e), what: `message "${textOf(e).slice(0, 40)}" is not in a live region` });
  }
  // duplicate ids
  const ids = new Map<string, number>(); for (const e of document.querySelectorAll('[id]')) ids.set(e.id, (ids.get(e.id) ?? 0) + 1);
  for (const [id, n] of ids) if (n > 1) out.push({ rule: 'dup-id', where: `#${id}`, what: `${n} elements share this id` });
  // contrast of text
  const bgOf = (e: Element): { r: number; g: number; b: number } => {
    const stack: Array<{ r: number; g: number; b: number; a: number }> = [];
    for (let n: Element | null = e; n; n = n.parentElement) { const c = hex(getComputedStyle(n).backgroundColor); if (c && c.a > 0) { stack.push(c); if (c.a >= 1) break; } }
    let base = { r: 255, g: 255, b: 255 };
    for (const c of stack.reverse()) base = over(c, base);
    return base;
  };
  const seen = new Set<string>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const e = n.parentElement; if (!e || !(n.textContent ?? '').trim() || !visible(e)) continue;
    if (['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(e.tagName)) continue;
    if ((e as HTMLElement).closest('[disabled], [aria-disabled="true"]')) continue;   // disabled controls are exempt (WCAG 1.4.3)
    const s = getComputedStyle(e);
    const fg = hex(s.color); if (!fg) continue;
    const bg = bgOf(e);
    const eff = over({ ...fg, a: fg.a * Number(s.opacity) }, bg);
    const size = parseFloat(s.fontSize), bold = Number(s.fontWeight) >= 700;
    const need = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
    const r = ratio(eff, bg);
    if (r < need) { const k = `${where(e)}|${s.color}|${s.backgroundColor}`; if (!seen.has(k)) { seen.add(k); out.push({ rule: 'contrast', where: where(e), what: `${r.toFixed(2)}:1 (needs ${need}) "${(n.textContent ?? '').trim().slice(0, 30)}" ${s.color} on rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)}) ${size}px` }); } }
  }
  // the border of a field against what is around it (WCAG 1.4.11: 3:1)
  for (const e of document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea')) {
    if (!visible(e)) continue;
    const s = getComputedStyle(e); const b = hex(s.borderTopColor); const bw = parseFloat(s.borderTopWidth);
    const around = bgOf(e.parentElement ?? e); const own = hex(s.backgroundColor);
    if (!b || bw === 0) { if (!own || ratio(own, around) < 3) out.push({ rule: 'field-border', where: where(e), what: 'field has no border and its fill is too close to the page' }); continue; }
    const r = ratio(over(b, around), around);
    if (r < 3) { const k = `fb|${s.borderTopColor}`; if (!seen.has(k)) { seen.add(k); out.push({ rule: 'field-border', where: where(e), what: `field border ${r.toFixed(2)}:1 (needs 3) ${s.borderTopColor}` }); } }
  }
  return out;
};

const FOCUS = () => {
  // every focusable thing: does a focus ring show? (outline-style none with no box-shadow is a hidden focus)
  const out: Array<{ rule: string; where: string; what: string }> = [];
  for (const e of document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex="0"]')) {
    const r = e.getBoundingClientRect(); if (!r.width || !r.height) continue;
    e.focus({ preventScroll: true });
    if (document.activeElement !== e) continue;
    const s = getComputedStyle(e);
    const ring = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0;
    if (!ring && s.boxShadow === 'none') out.push({ rule: 'focus-ring', where: `${e.tagName.toLowerCase()}${e.getAttribute('data-testid') ? `[${e.getAttribute('data-testid')}]` : e.className ? '.' + String(e.className).split(' ')[0] : ''}`, what: 'no visible focus indicator' });
    (document.activeElement as HTMLElement).blur();
  }
  return out;
};

const ev = async (p: Page, f: () => unknown) => { if (f === FOCUS) await p.keyboard.press('Shift');   // (a key first: the browser shows :focus-visible only after keyboard use)
   await p.evaluate('window.__name = window.__name || ((f) => f)'); return p.evaluate(f) as Promise<Array<{ rule: string; where: string; what: string }>>; };   // (tsx adds a __name helper to functions)
const browser = await chromium.launch({ channel: 'chrome' });
const result: Record<string, Array<{ rule: string; where: string; what: string }>> = {};
const pages = new Map<Who, Page>();
async function pageFor(who: Who) {
  let p = pages.get(who); if (p) return p;
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: lang === 'ar' ? 'ar-QA' : 'en-GB' });
  await ctx.addCookies([{ name: 'lang', value: lang, url: web }]);
  p = await ctx.newPage();
  await p.goto(`${web}/sign-in`);
  await p.locator('input[name="email"]').fill(PEOPLE[who][0]); await p.locator('input[name="password"]').fill(PEOPLE[who][1]); await p.locator('form button[type="submit"]').click();
  await p.waitForURL((u) => !u.pathname.includes('sign-in'));
  pages.set(who, p); return p;
}
const dedupe = (xs: Array<{ rule: string; where: string; what: string }>) => { const m = new Map(xs.map((x) => [`${x.rule}|${x.where}|${x.what}`, x])); return [...m.values()]; };
// the sign-in page itself (nobody signed in)
{ const ctx = await browser.newContext({ locale: lang === 'ar' ? 'ar-QA' : 'en-GB' }); await ctx.addCookies([{ name: 'lang', value: lang, url: web }]); const p = await ctx.newPage(); await p.goto(`${web}/sign-in`); await p.locator('input[name="email"]').waitFor(); result['/sign-in'] = dedupe([...(await ev(p, SCAN)), ...(await ev(p, FOCUS))]); await ctx.close(); }
for (const [who, path] of SCREENS) {
  const p = await pageFor(who);
  await p.goto(`${web}${path}`).catch(() => undefined);
  await p.waitForLoadState('networkidle').catch(() => undefined);
  await p.waitForTimeout(600);
  result[`${who} ${path}`] = dedupe([...(await ev(p, SCAN)), ...(await ev(p, FOCUS))]);
}
// the inbox with an RFQ pane on each step, the shortcuts dialog and the compose window
{
  const p = await pageFor('sara');
  await p.goto(`${web}/inbox`); await p.getByTestId('mail-row').first().waitFor();
  const ids = await p.evaluate(async () => ((await (await fetch('/api/proxy/inbox/rfqs?folder=needs_me&limit=200', { credentials: 'include' })).json()) as { items: Array<{ rfqId: string; work: { step: string } }> }).items.map((i) => ({ id: i.rfqId, step: i.work.step })));
  const byStep = new Map<string, string>(); for (const i of ids) if (!byStep.has(i.step)) byStep.set(i.step, i.id);
  const more = await p.evaluate(async () => ((await (await fetch('/api/proxy/inbox/rfqs?folder=waiting_partners&limit=5', { credentials: 'include' })).json()) as { items: Array<{ rfqId: string; work: { step: string } }> }).items.map((i) => ({ id: i.rfqId, step: i.work.step })));
  for (const i of more) if (!byStep.has(i.step)) byStep.set(i.step, i.id);
  for (const [step, id] of byStep) {
    await p.goto(`${web}/inbox?rfq=${id}`); await p.locator('[data-testid="rfq-pane"][data-step]').waitFor().catch(() => undefined); await p.waitForTimeout(800);
    result[`sara pane:${step}`] = dedupe([...(await ev(p, SCAN)), ...(await ev(p, FOCUS))]);
  }
  await p.goto(`${web}/inbox`); await p.getByTestId('mail-row').first().waitFor();
  await p.getByTestId('mail-row').nth(2).click(); await p.getByTestId('conversation').waitFor(); await p.waitForTimeout(400);
  result['sara inbox with a mail open'] = dedupe([...(await ev(p, SCAN)), ...(await ev(p, FOCUS))]);
  await p.keyboard.press('Shift+?'); await p.waitForTimeout(400);
  result['sara shortcuts dialog'] = dedupe(await ev(p, SCAN)); await p.keyboard.press('Escape');
  await p.keyboard.press('n'); await p.waitForTimeout(1200);
  result['sara new mail editor'] = dedupe([...(await ev(p, SCAN)), ...(await ev(p, FOCUS))]);
}
await browser.close();
fs.mkdirSync('e2e/.results', { recursive: true });
fs.writeFileSync(`e2e/.results/a11y-scan-${lang}-${process.env.SCAN_LABEL ?? 'run'}.json`, JSON.stringify(result, null, 1));
const byRule = new Map<string, number>();
for (const [k, xs] of Object.entries(result)) { for (const x of xs) byRule.set(x.rule, (byRule.get(x.rule) ?? 0) + 1); console.log(`${k}: ${xs.length}`); for (const x of xs.slice(0, 40)) console.log(`   ${x.rule} ${x.where}: ${x.what}`); }
console.log('TOTAL BY RULE', Object.fromEntries(byRule));
