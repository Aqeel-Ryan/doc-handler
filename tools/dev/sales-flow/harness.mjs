/* global setTimeout */
// Shared pieces of the Sales flow test: a signed-in browser, API calls as that person, mail sent through the local mail test server, and a screenshot after every step.
// Run the mail server first (pnpm mailtest:up) and the app with the test CA trusted (MAIL_SYNC_SECONDS=15 pnpm mailtest:dev).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { sendMail as rawSend } from '../mailtest/scripts/send.mjs';
import { passwordFor } from '../mailtest/scripts/lib.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const WEB = process.env.WEB ?? 'http://localhost:3000';
export { passwordFor };

/**
 * Sends one mail through the test server, as a real provider would deliver it: with the Authentication-Results header the server's own name stamps (pass for SPF, DKIM and DMARC).
 * The test server itself checks nothing, so without this MARSA rightly calls every sender unverified and will not read a partner's price.
 */
export function sendMail(m) {
  const from = String(m.from).includes('@') ? String(m.from) : null;
  return rawSend({ ...m, headers: { 'Authentication-Results': `mail.marsa.local; spf=pass smtp.mailfrom=${from ?? 'sender'}; dkim=pass; dmarc=pass`, ...(m.headers ?? {}) } });
}

/** A dev account's password from .local-credentials (written by pnpm db:seed). */
export function devPassword(key) {
  const line = fs.readFileSync(path.join(ROOT, '.local-credentials'), 'utf8').split('\n').find((l) => l.startsWith(`${key}=`));
  if (!line) throw new Error(`No ${key} in .local-credentials`);
  return line.split(/\s+/)[2];
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function openSession({ email, key, viewport = { width: 1500, height: 950 }, origin = WEB }) {
  const browser = await chromium.launch();
  // A signed-in session is kept between runs (tmp/sessions): the sign-in limit (20 per 10 minutes) is a real protection and stays on, so a test must not sign in again and again.
  const file = path.join(ROOT, 'tmp', 'sessions', `${key}-${new URL(origin).port || '80'}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let ctx = await browser.newContext({ viewport, ...(fs.existsSync(file) ? { storageState: file } : {}) });
  let page = await ctx.newPage();
  const problems = [];
  const watch = (pg) => {
    pg.on('pageerror', (e) => problems.push(`page error: ${String(e).slice(0, 200)}`));
    pg.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text().slice(0, 200)}`); });
  };
  watch(page);
  const alive = fs.existsSync(file) && (await ctx.request.get(`${origin}/api/proxy/me`).then((r) => r.ok()).catch(() => false));
  if (!alive) {
    await ctx.close();
    ctx = await browser.newContext({ viewport });
    page = await ctx.newPage(); watch(page);
    await page.goto(`${origin}/sign-in`);
    await page.fill('input[type=email]', email);
    await page.fill('input[type=password]', devPassword(key));
    await page.keyboard.press('Enter');
    await page.waitForURL((u) => !u.pathname.includes('sign-in'), { timeout: 30000 });
    await ctx.storageState({ path: file });
  }
  const csrf = async () => (await ctx.cookies()).find((c) => /marsa_csrf$/.test(c.name))?.value ?? '';
  /** An API call as the signed-in person (through the web app's proxy, like the browser does). */
  const api = async (method, p, body) => {
    const headers = { 'content-type': 'application/json', ...(method === 'GET' ? {} : { 'x-csrf-token': await csrf() }) };
    const r = await ctx.request.fetch(`${origin}/api/proxy${p}`, { method, headers, data: body === undefined ? undefined : JSON.stringify(body) });
    let json = null; try { json = await r.json(); } catch { /* no body */ }
    return { status: r.status(), body: json };
  };
  return { browser, ctx, page, api, problems, close: () => browser.close() };
}

/** Screenshots and a plain log of what was seen, one numbered entry per step. */
export function recorder(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const steps = [];
  let n = 0, sub = 0;
  return {
    dir, steps,
    /** Optional: { page } of a second window on the PREVIOUS build of the app, shot at the same address after every step; and problems() returning (and clearing) what the browser reported. */
    before: null, problems: null,
    /** Names the next screenshots after the step they belong to (step 3 gives 03a-..., 03b-...). */
    step(no) { n = no; sub = 0; },
    async shot(page, name, note = '', findings = []) {
      findings = [...findings];
      sub += 1;
      const file = `${String(n).padStart(2, '0')}${String.fromCharCode(96 + sub)}-${name}.png`;
      await page.screenshot({ path: path.join(dir, file), fullPage: true });
      // What the browser itself reported while this step ran: an error a person would never see is still an error.
      for (const p of this.problems ? this.problems() : []) findings = [...findings, `✗ browser: ${p}`];
      let beforeFile = null;
      if (this.before) {
        try {
          const u = new URL(page.url());
          if (/^\/(jobs|inbox|tasks|insights|quotes|bookings|settings)/.test(u.pathname)) {
            await this.before.page.goto(`${this.before.origin}${u.pathname}${u.search}`, { waitUntil: 'networkidle', timeout: 45000 });
            await sleep(900);
            beforeFile = `before-${file}`;
            await this.before.page.screenshot({ path: path.join(dir, beforeFile), fullPage: true });
          }
        } catch (e) { findings = [...findings, `WARNING: the previous build could not be shot (${String(e.message).slice(0, 60)})`]; }
      }
      steps.push({ n, name, file, before: beforeFile, note, findings });
      console.log(`\n[${String(n).padStart(2, '0')}${String.fromCharCode(96 + sub)}] ${name}${note ? ` — ${note}` : ''}${findings.length ? `\n     ${findings.map((f) => `• ${f}`).join('\n     ')}` : ''}`);
      return file;
    },
    save() {
      fs.writeFileSync(path.join(dir, 'steps.json'), JSON.stringify(steps, null, 2));
      // A contact sheet to open in a browser: every step's screenshot with what was checked on it (green passed, red failed).
      const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const cls = (f) => (f.startsWith('✓') ? 'ok' : f.startsWith('✗') || f.startsWith('WARNING') ? 'bad' : '');
      const fails = steps.flatMap((x) => x.findings).filter((f) => cls(f) === 'bad').length;
      fs.writeFileSync(path.join(dir, 'report.html'), `<!doctype html><meta charset="utf-8"><title>Sales flow: ${esc(path.basename(dir))}</title>
<style>body{font:15px/1.45 system-ui,sans-serif;margin:0;background:#f5f6f4;color:#16242c}header{padding:20px 28px;background:#17303b;color:#fff}h1{margin:0;font-size:22px}main{display:grid;gap:22px;padding:24px 28px;max-width:1500px;margin:auto}
section.pair{grid-template-columns:1fr 1fr minmax(260px,380px)}.b span{display:block;padding:6px 12px;font-weight:700;font-size:12px;letter-spacing:.06em;background:#eef1ef}.b+.b span{background:#dff1ea}section{background:#fff;border:1px solid #dde2e0;border-radius:14px;overflow:hidden;display:grid;grid-template-columns:minmax(300px,520px) 1fr}section img{width:100%;display:block;border-inline-end:1px solid #dde2e0}
.t{padding:18px 22px}.t h2{margin:0 0 4px;font-size:17px}.t small{color:#46555e}ul{padding-inline-start:18px;margin:10px 0 0}li{margin:4px 0}.ok{color:#0b5c45}.bad{color:#a3322a;font-weight:600}a{color:#0b6b73}
@media(max-width:900px){section{grid-template-columns:1fr}}</style>
<header><h1>Sales flow: ${esc(path.basename(dir))}</h1><div>${steps.length} screenshots · ${fails ? `${fails} check(s) failed` : 'every check passed'}</div></header>
<main>${steps.map((x) => `<section class="${x.before ? 'pair' : ''}">${x.before ? `<div class="b"><span>BEFORE (previous build)</span><a href="${x.before}"><img src="${x.before}" alt="before" loading="lazy"></a></div>` : ''}<div class="b">${x.before ? '<span>AFTER (this build)</span>' : ''}<a href="${x.file}"><img src="${x.file}" alt="${esc(x.name)}" loading="lazy"></a></div><div class="t"><h2>${esc(x.file.replace(/\.png$/, ''))}</h2><small>${esc(x.note)}</small><ul>${x.findings.map((f) => `<li class="${cls(f)}">${esc(f)}</li>`).join('')}</ul></div></section>`).join('')}</main>`);
    },
  };
}

/** Waits until fn returns something truthy (or throws on timeout). */
export async function until(label, fn, { ms = 90000, every = 2000 } = {}) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${label}`);
    await sleep(every);
  }
}
