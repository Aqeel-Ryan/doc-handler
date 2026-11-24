/* global document */
// Walks every screen each kind of account can reach and checks what a person would notice: the page loads, no error in the console or from the server, no raw
// "undefined" / "[object Object]" / "NaN" on screen, nothing wider than the window (desktop and phone), no unlabeled button, no broken image, and every
// harmless control (tabs, filters, folds, sort buttons, "New ..." forms) opens without an error. It presses nothing that sends, saves, deletes or hands on:
// those are covered by the flow scripts. One screenshot per screen; report.html opens in a browser.
//   node tools/dev/dept-sweep/sweep.mjs [--only owner,dept.sales] [--mobile] [--before http://127.0.0.1:3100]
// --before: a second window on the PREVIOUS build of the web app is shot at the same address, so the report shows before and after side by side.
import fs from 'node:fs';
import path from 'node:path';
import { openSession, recorder, ROOT, WEB, sleep } from '../sales-flow/harness.mjs';

const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const ACCOUNTS = [
  ['owner', 'owner@marsa.local'], ['sales.a', 'sales.a@marsa.local'], ['dept.sales', 'sales@marsa.local'], ['dept.operations', 'operations@marsa.local'],
  ['dept.customs', 'customs@marsa.local'], ['dept.transport', 'transport@marsa.local'], ['dept.accounts', 'accounts@marsa.local'],
].filter(([k]) => !only || only.includes(k));

const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-');
const rec = recorder(path.join(ROOT, 'tmp', 'dept-sweep', stamp));
const SAFE = /^(filter|sort|show|hide|expand|collapse|more|all|to do|today|this week|this month|open|closed|list|board|table|calendar|details?|history|columns?|search|new enquiry|new job|new booking|new client|help|menu|English|العربية)\b/i;
const NEVER = /(send|delete|remove|discard|disconnect|purge|reset|sign out|log ?out|approve|reject|cancel|archive|hand|submit|confirm|accept|apply|save|create|import|connect|invite|merge|decline|lost|won|issue|pay|record|book|generate|read again|enter price|prepare|compare|extend|reopen|upload|revoke|deactivate|block|mark|use this)/i;
const findings = []; const notFor = [];
const add = (acct, route, kind, text) => { findings.push({ acct, route, kind, text }); console.log(`   ✗ [${kind}] ${text}`); };

for (const [key, email] of ACCOUNTS) {
  console.log(`\n═════ ${key} (${email})`);
  rec.step(ACCOUNTS.findIndex(([k]) => k === key) + 1);
  const login = async (origin) => { for (let t = 0; t < 4; t++) { try { return await openSession({ email, key, origin }); } catch (e) { console.log(`   (sign-in attempt ${t + 1} failed: ${String(e.message).slice(0, 50)})`); await sleep(8000); } } throw new Error('could not sign in as ' + key); };
  const s = await login(WEB);
  const { page } = s;
  const prev = args.includes('--before') ? await login(args[args.indexOf('--before') + 1]) : null;
  rec.before = prev ? { page: prev.page, origin: args[args.indexOf('--before') + 1] } : null;
  rec.problems = () => s.problems.splice(0);
  const bad = []; page.on('response', (r) => { if (r.url().includes('/api/proxy') && r.status() >= 400 && r.status() !== 401) bad.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname.replace('/api/proxy', '')}`); });
  const me = (await s.api('GET', '/me')).body;
  console.log(`   role ${me?.user?.role}, department ${me?.user?.department ?? '-'}, landing ${me?.landing}`);
  await page.goto(WEB + '/', { waitUntil: 'networkidle' });
  const links = [...new Set(await page.locator('nav a[href^="/"], aside a[href^="/"]').evaluateAll((a) => a.map((x) => x.getAttribute('href'))))].filter((h) => h && !/sign-out|logout/.test(h));
  const extra = ['/jobs', '/tasks', '/inbox', '/insights', '/quotes', '/bookings', '/partners', '/clients', '/rates', '/margin-rules', '/tracking', '/account', '/help', '/team', '/settings', '/audit', '/receivables', '/invoices', '/customs-rules', '/expected-documents', '/hauliers', '/tariff', '/sanctions', '/alerts', '/today', '/review', '/shipments', '/messages'];
  // The job pages too: the busiest screens, one per department stage this account can see (newest first, at most 6 of different stages).
  const jl = (await s.api('GET', '/jobs')).body ?? [];
  const seen = new Set(); const jobRoutes = [];
  for (const j of jl) { const k = `${j.current_department}/${j.stage}`; if (seen.has(k) && jobRoutes.length >= 3) continue; seen.add(k); jobRoutes.push(`/jobs/${j.id}`); if (jobRoutes.length >= 6) break; }
  const routes = [...new Set([...links, ...extra, ...jobRoutes])];
  console.log(`   ${routes.length} screens to visit`);
  for (const route of routes) {
    bad.length = 0; s.problems.length = 0;
    const mine = () => findings.filter((f) => f.acct === key && f.route === route);
    let res = await page.goto(WEB + route, { waitUntil: 'networkidle', timeout: 45000 }).catch((e) => ({ status: () => 0, err: e }));
    if (res.status() === 0) { await sleep(4000); res = await page.goto(WEB + route, { waitUntil: 'networkidle', timeout: 45000 }).catch((e) => ({ status: () => 0, err: e })); }
    await sleep(600);
    const code = res.status();
    const denied = /not allowed|no access|forbidden|403|not found/i.test(await page.locator('main').innerText().catch(() => '')) && code !== 200;
    if (code >= 500 || code === 0) { add(key, route, 'load', `HTTP ${code || 'no response'}`); await rec.shot(page, `${key}${route.replace(/[^a-z0-9]+/gi, '-')}`.replace(/-$/, ''), `${route} · HTTP ${code || 'no response'}`, mine().map((f) => `✗ ${f.kind}: ${f.text}`)).catch(() => {}); continue; }
    if (code === 404 || page.url().includes('/sign-in') || denied) { console.log(`   · ${route}: not for this account (${code})`); notFor.push(`${key} ${route}`); continue; }
    const text = await page.locator('main').innerText().catch(() => '');
    for (const m of text.matchAll(/\b(undefined|\[object Object\]|NaN|null)\b/g)) { add(key, route, 'text', `shows "${m[0]}" on screen`); break; }
    const alerts = await page.locator('main [role=alert]:visible, main .notice.error:visible, main .error:visible').allInnerTexts().catch(() => []);
    for (const t of alerts.filter((t) => t.trim())) add(key, route, 'visible error', `an error is showing on the page: “${t.trim().slice(0, 90)}”`);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 4) add(key, route, 'layout', `page is ${wide}px wider than the window`);
    const noname = await page.locator('main button, main a').evaluateAll((els) => els.filter((e) => !(e.textContent || '').trim() && !e.getAttribute('aria-label') && !e.getAttribute('title') && !e.querySelector('img[alt]')).length);
    if (noname) add(key, route, 'a11y', `${noname} button/link(s) with no text or label`);
    const imgs = await page.locator('main img').evaluateAll((els) => els.filter((e) => e.complete && e.naturalWidth === 0).length);
    if (imgs) add(key, route, 'image', `${imgs} broken image(s)`);
    for (const p of s.problems.splice(0)) add(key, route, 'console', `on load: ${p}`);
    for (const b of [...new Set(bad.splice(0))]) add(key, route, 'server', `on load: ${b}`);
    // harmless controls: each one is pressed, and what happened is written down
    const ctl = page.locator('main button:visible, main summary:visible, main [role=tab]:visible');
    const n = Math.min(await ctl.count(), 14); const log = [];
    for (let i = 0; i < n && !page.isClosed(); i++) {
      const el = ctl.nth(i);
      const label = ((await el.textContent().catch(() => '')) || (await el.getAttribute('aria-label').catch(() => '')) || '').trim();
      const tag = await el.evaluate((e) => e.tagName + (e.getAttribute('role') || '')).catch(() => '');
      if (!label || NEVER.test(label) || !(SAFE.test(label) || /SUMMARY|tab/i.test(tag))) continue;
      await el.click({ timeout: 3000 }).catch(() => {}); await sleep(350);
      if (page.isClosed()) { add(key, route, 'crash', `the window closed after pressing “${label.slice(0, 40)}”`); break; }
      const errs = [...s.problems.splice(0), ...new Set(bad.splice(0))];
      const alert = (await page.locator('main [role=alert]:visible').allInnerTexts().catch(() => [])).filter((t) => t.trim() && !alerts.includes(t));
      if (errs.length || alert.length) { for (const e of [...errs, ...alert]) add(key, route, 'control', `after pressing “${label.slice(0, 40)}”: ${String(e).slice(0, 140)}`); log.push(`✗ pressed “${label.slice(0, 40)}”: error`); }
      else log.push(`pressed “${label.slice(0, 40)}”: nothing wrong`);
      await page.keyboard.press('Escape').catch(() => {});
      if (!page.url().startsWith(WEB + route.split('?')[0]) && !page.url().startsWith(WEB + '/')) await page.goBack().catch(() => {});
    }
    // the same screen at phone width
    if (args.includes('--mobile') && !page.isClosed()) {
      await page.setViewportSize({ width: 390, height: 800 }); await sleep(400);
      const w = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (w > 4) add(key, route, 'mobile', `${w}px wider than a phone screen`);
      await page.setViewportSize({ width: 1500, height: 950 }); await sleep(200);
    }
    if (page.isClosed()) break;
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    const fl = mine().map((f) => `✗ ${f.kind}: ${f.text}`);
    await rec.shot(page, `${key}${route.replace(/[^a-z0-9]+/gi, '-')}`.replace(/-$/, ''), `${route} · ${code} · ${h}px · ${log.length} control(s) pressed`, [
      ...fl, ...(fl.length ? [] : ['✓ loads; nothing in the console, no failed server call, no error on screen, nothing wider than the window']), ...log.map((l) => (l.startsWith('✗') ? l : `· ${l}`)),
    ]);
  }
  await s.close();
}
rec.save();
fs.writeFileSync(path.join(rec.dir, 'findings.json'), JSON.stringify({ findings, notFor }, null, 2));
console.log(`\n${findings.length} finding(s)`);
const by = {}; for (const f of findings) (by[`${f.kind}: ${f.text}`] ??= []).push(`${f.acct}${f.route}`);
for (const [k, v] of Object.entries(by)) console.log(` - ${k}\n     ${v.slice(0, 6).join(', ')}${v.length > 6 ? ` … +${v.length - 6}` : ''}`);
console.log(`\nReport: ${path.join(rec.dir, 'report.html')}`);
