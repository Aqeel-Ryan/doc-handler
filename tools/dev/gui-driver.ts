// The GUI DRIVER for the blind end-to-end run (round 5.4): a person who has seen no code works jobs through the screens, with only this tool and the user guides (docs/guides). Test-only.
//   pnpm exec tsx tools/dev/gui-driver.ts serve         starts its OWN e2e stack (e2e/run.ts held up, the guide seed e2e/guide-seed.ts, the fake mail, the Meta stand-in, fake readers) and one persistent browser; stays in the foreground
//   pnpm exec tsx tools/dev/gui-driver.ts <command> ... the thin client: sends the command to the running server and prints the answer
// THE TESTER'S COMMANDS (the only ones the guide-tester agent may run; tools/dev/agent-guard-lib.mjs): open, look, click, type, choose, press, upload, clicks, reset-clicks, shot, as, world mail-in|partner-reply|customer-reply|colleague-answer|whatsapp-in|whatsapp-phone|whatsapp-tap|files.
// THE MAIN SESSION'S COMMANDS (never given to the tester): job <name>, verify <job>, world state rfq <ref|token>, world state outbox, record, status, stop.
// What the tester is shown is PLAIN TEXT made from the accessibility tree (what a screen reader gets): never HTML, an id, a test id, a class, a data-attribute, a stack trace, a file path or a log line. Every error is one plain sentence.
// The main session's RECORD of a job (every command and its result, the clicks with the page each was on, times) goes to <scratch>/guide-runs/<job>.json and is never shown to the tester.
// Ports and database (so a run never meets the main e2e stack or another helper's): E2E_API_PORT (4340), E2E_WEB_PORT (3340), E2E_DB (spot_e2e_g54), E2E_REDIS_DB (12); the control port is the API port + 9.
// The web build is reused (E2E_SKIP_BUILD=1) when apps/web/.next exists; GUIDE_BUILD=1 builds it first. GUIDE_HEADED=1 shows the browser. Nothing here calls a model.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '../..');
const API_PORT = Number(process.env.E2E_API_PORT ?? 4340), WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3340);
const DB_NAME = process.env.E2E_DB ?? 'spot_e2e_g54', REDIS_DB = process.env.E2E_REDIS_DB ?? '12';
const CTL_PORT = Number(process.env.GUIDE_DRIVER_PORT ?? API_PORT + 9);
const RUNS = process.env.GUIDE_RUNS_DIR ?? '/private/tmp/claude-501/s/032577127290/scratchpad/guide-runs';
const FILES = path.join(root, 'tools/dev/guide-tester-files');
const ORIGIN = `http://127.0.0.1:${WEB_PORT}`, API = `http://127.0.0.1:${API_PORT}`, INBOX = `http://127.0.0.1:${API_PORT + 7}`, STANDIN = `http://127.0.0.1:${API_PORT + 8}`;
const PG_PORT = process.env.PG_PORT ?? '5442';

import { TESTER_COMMANDS } from './gui-driver-commands.ts';

// ------------------------------------------------------------------------------------------------ the thin client
async function client(argv: string[]): Promise<number> {
  const cmd = argv.join(' ');
  void cmd;
  try {
    const r = await fetch(`http://127.0.0.1:${CTL_PORT}/cmd`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ argv }), signal: AbortSignal.timeout(170_000) });
    const j = (await r.json()) as { ok: boolean; out: string };
    console.log(j.out);
    return j.ok ? 0 : 1;
  } catch { console.log('The screen tool is not running, or did not answer. Tell the person who gave you this task.'); return 2; }
}

// ------------------------------------------------------------------------------------------------ plain words
class Plain extends Error {}   // an error whose message is already one plain sentence for the tester
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const mask = (s: string) => s.replace(UUID, '…');
const short = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const maskUrl = (u: string) => { try { const x = new URL(u); return mask(`${x.pathname}${x.search}`); } catch { return mask(u); } };
const unescape = (s: string) => s.replace(/\\n/g, '\n');
/** One plain sentence for any failure: never a selector, a call log, a path or a stack. */
const plainError = (e: unknown): string => {
  if (e instanceof Plain) return e.message;
  const m = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  if (/Timeout|timeout/.test(m)) return 'That did not respond in time. The thing may not be available yet, or the page is still loading. Use look to see the screen.';
  if (/not an input|not editable|Element is not/.test(m)) return 'That cannot be typed into.';
  if (/net::|ERR_|Target closed|closed/.test(m)) return 'The screen could not be reached just now. Try once more.';
  return 'That did not work. Use look to see the screen and try another way.';
};

// ------------------------------------------------------------------------------------------------ the server
interface ClickRec { n: number; at: string; kind: string; name: string; page: string; inPage?: string }
interface Entry { i: number; ms: number; cmd: string[]; ok: boolean; out: string; page: string; clicks: number; error?: string; pageClicks?: number }

async function serve() {
  const { chromium } = await import('@playwright/test');
  if (API_PORT === 4110 || WEB_PORT === 3110 || DB_NAME === 'spot_e2e') throw new Error('refusing to use the main e2e stack (ports 4110/3110, database spot_e2e): set E2E_API_PORT, E2E_WEB_PORT, E2E_DB');
  fs.mkdirSync(RUNS, { recursive: true });
  const logs = path.join(RUNS, '.stack-logs');
  const stackLog = path.join(RUNS, '.stack.log');
  // 1. the stack (its own state record and logs, so another run side by side is never swept)
  const skip = process.env.GUIDE_BUILD === '1' ? undefined : fs.existsSync(path.join(root, 'apps/web/.next/BUILD_ID')) ? '1' : undefined;
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>), E2E_API_PORT: String(API_PORT), E2E_WEB_PORT: String(WEB_PORT), E2E_DB: DB_NAME, E2E_REDIS_DB: REDIS_DB,
    E2E_HOLD_FOR_TEST: '1', E2E_SEED: 'e2e/guide-seed.ts', E2E_STATE: path.join(RUNS, '.stack-state.json'), E2E_LOGS: logs, ...(skip ? { E2E_SKIP_BUILD: skip } : {}),
  };
  fs.rmSync(stackLog, { force: true });
  const out = fs.openSync(stackLog, 'w');
  const stack: ChildProcess = spawn('pnpm', ['exec', 'tsx', 'e2e/run.ts'], { cwd: root, env, stdio: ['ignore', out, out], detached: true });
  const stopStack = () => { try { process.kill(-stack.pid!, 'SIGTERM'); } catch { /* gone */ } };
  let up = false;
  const until = Date.now() + 600_000;
  while (Date.now() < until && !up) {
    await new Promise((r) => setTimeout(r, 1000));
    up = fs.readFileSync(stackLog, 'utf8').includes('E2E_STACK_UP');
    if (stack.exitCode !== null) { console.error(`the stack stopped while starting (see ${stackLog})`); process.exit(1); }
  }
  if (!up) { stopStack(); console.error(`the stack did not come up (see ${stackLog})`); process.exit(1); }

  // 2. the world: the fake door's outbox, the worker's test inbox, the Meta stand-in, the database
  Object.assign(process.env, { API_URL: API, WEB_ORIGIN: ORIGIN, E2E_INBOX_URL: INBOX, META_STANDIN_URL: STANDIN });
  const { rfc822, newMessageId, outbox, deliver } = await import('../../e2e/specs/journey-support.ts');
  const { standin, submitted } = await import('./meta-standin/client.ts');
  const { CUSTOMER_TEMPLATES } = await import('../../packages/intake/src/whatsapp/rules.ts');
  void rfc822; void newMessageId;
  const meta = standin(STANDIN);
  const pgm = createRequire(path.join(root, 'e2e/package.json'))('pg') as typeof import('pg');
  const dbUrl = `postgres://spot_app:spot_app@127.0.0.1:${PG_PORT}/${DB_NAME}`;
  async function withDb<T>(fn: (c: import('pg').Client) => Promise<T>): Promise<T> {
    const c = new pgm.Client({ connectionString: dbUrl });
    await c.connect();
    try {
      await c.query('BEGIN');
      const t = (await c.query(`SELECT tenant_id FROM company_directory LIMIT 1`)).rows[0]?.tenant_id as string;
      await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [t]);
      const r = await fn(c);
      await c.query('COMMIT');
      return r;
    } finally { await c.end(); }
  }

  const browser = await chromium.launch({ channel: 'chrome', headless: process.env.GUIDE_HEADED !== '1' });
  const PEOPLE: Record<string, { email: string; password: string }> = {
    admin: { email: 'admin@e2e.test', password: 'e2e-admin-password-1' }, owner: { email: 'owner@e2e.test', password: 'e2e-owner-password-1' },
    sara: { email: 'sara@e2e.test', password: 'e2e-coordinator-password-1' }, omar: { email: 'omar@e2e.test', password: 'e2e-coordinator-password-1' }, mina: { email: 'mina@e2e.test', password: 'e2e-manager-password-1' },
  };
  const newCtx = async () => { const c = await browser.newContext({ baseURL: ORIGIN, locale: 'en-GB', viewport: { width: 1360, height: 900 }, acceptDownloads: true }); await c.addCookies([{ name: 'lang', value: 'en', url: ORIGIN }]); return c; };
  async function signInOn(page: import('@playwright/test').Page, email: string, password: string) {
    await page.goto('/sign-in');
    await page.getByLabel('Your email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 20_000 }).catch(() => undefined);
    return !new URL(page.url()).pathname.startsWith('/sign-in');
  }
  // hidden world sessions (the Admin's and the Owner's), used only to set things up and to read what the tester may not
  const worldPages = new Map<string, import('@playwright/test').Page>();
  async function worldPage(who: 'admin' | 'owner') {
    let p = worldPages.get(who);
    if (!p) { const c = await newCtx(); p = await c.newPage(); if (!(await signInOn(p, PEOPLE[who]!.email, PEOPLE[who]!.password))) throw new Error(`world sign-in failed for ${who}`); worldPages.set(who, p); }
    return p;
  }
  async function apiSend<T = Record<string, any>>(who: 'admin' | 'owner', method: 'POST' | 'PATCH' | 'PUT', p: string, body?: unknown): Promise<T> {
    const page = await worldPage(who);
    const token = ((await (await page.request.get(`${ORIGIN}/api/proxy/me`)).json()) as { csrf: string }).csrf;
    const r = await page.request.fetch(`${ORIGIN}/api/proxy${p}`, { method, headers: { 'x-csrf-token': token, 'content-type': 'application/json' }, data: body === undefined ? undefined : JSON.stringify(body) });
    if (!r.ok()) throw new Error(`${method} ${p} answered ${r.status()}: ${await r.text()}`);
    return (await r.json().catch(() => ({}))) as T;
  }
  // the WhatsApp customer line: connected as the Admin does it, switched on (the quiet time is 0 so a chat is sorted at once)
  const LINE = { line: 'customer', phoneNumberId: '5550001', wabaId: '6660001', accessToken: 'EAAe2e-customer-token-0123456789', appSecret: 'e2ecustomerappsecret0001', verifyToken: 'e2e-verify-customer' };
  {
    const put = await apiSend<{ lines: Record<string, { webhookUrl: string | null }> }>('admin', 'PUT', '/settings/whatsapp/line', LINE);
    const shake = await meta.line({ phoneNumberId: LINE.phoneNumberId, wabaId: LINE.wabaId, token: LINE.accessToken, appSecret: LINE.appSecret, webhookUrl: put.lines.customer!.webhookUrl, verifyToken: LINE.verifyToken, displayPhone: '+974 4444 0001', verifiedName: 'Gulf Example Freight' });
    if (shake.handshake !== 'ok') throw new Error(`the WhatsApp stand-in's handshake did not pass: ${shake.handshake}`);
    await meta.templates(submitted(LINE.wabaId, CUSTOMER_TEMPLATES as never, { notify: false }));
    await apiSend('admin', 'POST', '/settings/whatsapp/sync', { line: 'customer' });
    await apiSend('admin', 'PATCH', '/settings/whatsapp', { line: 'customer', enabled: true });
    await withDb(async (c) => { await c.query(`UPDATE company_setting SET whatsapp_quiet_minutes = 0`); });
  }

  // 3. the tester's browser (one persistent session at a time) and the job record
  let ctx = await newCtx();
  let page = await ctx.newPage();
  let job = 'adhoc', jobStart = Date.now();
  let clicks: ClickRec[] = [];
  let entries: Entry[] = [];
  let verifyResult: unknown = null;
  let lastLook: string[] = [];
  const notes: string[] = [];   // things that happened on their own since the last command (a box answered, a window closed, a file saved)
  const COUNTER = `(() => { if (window.__counting) return; window.__counting = true;
    const push = (w) => { try { const a = JSON.parse(sessionStorage.getItem('__clicks') || '[]'); a.push(w); sessionStorage.setItem('__clicks', JSON.stringify(a)); } catch (e) {} };
    const name = (el) => el.getAttribute('data-testid') || el.getAttribute('name') || (el.textContent || '').trim().slice(0, 40) || el.tagName.toLowerCase();
    addEventListener('click', (e) => { if (!e.isTrusted || !(e.target instanceof Element)) return; const t = e.target.closest('button, input, select, a, summary, [role=button], [role=switch]'); if (!t) return;
      const kind = t.tagName === 'INPUT' ? (t.type === 'radio' ? 'choose' : t.type === 'checkbox' ? 'tick' : 'click') : t.tagName === 'A' ? 'link' : 'press'; push(kind + ' ' + name(t)); }, true);
    addEventListener('change', (e) => { if (e.target instanceof HTMLSelectElement) push('select ' + name(e.target)); }, true); })();`;
  const wire = (c: typeof ctx) => {
    c.addInitScript(COUNTER).catch(() => undefined);
    c.on('page', async (p) => { if (await p.opener().catch(() => null)) { notes.push('A new window opened (a file or a preview) and was closed again; you are still on the same screen.'); setTimeout(() => void p.close().catch(() => undefined), 1500); } });
  };
  const wirePage = (p: typeof page) => {
    p.on('dialog', (d) => { notes.push(`A box appeared saying: "${short(mask(d.message()), 200)}". It was confirmed with OK.`); void d.accept().catch(() => undefined); });
    p.on('download', (d) => { notes.push(`A file was saved: ${d.suggestedFilename()}.`); });
  };
  wire(ctx); wirePage(page);
  const saveRecord = () => {
    fs.writeFileSync(path.join(RUNS, `${job}.json`), JSON.stringify({ job, started: new Date(jobStart).toISOString(), clicks, entries, verify: verifyResult }, null, 1));
  };
  const pageClicks = async () => page.evaluate(() => { try { return (JSON.parse(sessionStorage.getItem('__clicks') || '[]') as string[]).length; } catch { return -1; } }).catch(() => -1);
  const pageClickList = async () => page.evaluate(() => { try { return JSON.parse(sessionStorage.getItem('__clicks') || '[]') as string[]; } catch { return []; } }).catch(() => [] as string[]);
  /** Round 5.4: after an act the page is waited for until what it says stops changing (the same words twice in a row, 250 ms apart, at most 12 reads), so the next `look` is never an old view. */
  const settle = async () => {
    await page.waitForLoadState('domcontentloaded').catch(() => undefined);
    await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => undefined);
    await page.waitForTimeout(350);
    let prev = '';
    for (let i = 0; i < 12; i++) {
      const now = await page.evaluate(() => `${document.body.innerText.length}:${document.body.innerText.slice(0, 4000)}:${document.body.innerText.slice(-2000)}`).catch(() => '');
      if (now && now === prev) break;
      prev = now;
      await page.waitForTimeout(250);
    }
  };
  const where = () => maskUrl(page.url());
  /** What the screen says on its own after an action (a message, a warning). */
  const screenSays = async (): Promise<string> => {
    const t = await page.locator('[role=alert], [role=status]').evaluateAll((els) => els.map((e) => (e as HTMLElement).innerText.trim()).filter(Boolean)).catch(() => [] as string[]);
    const u = [...new Set(t)].filter((x) => x.length < 400);
    return u.length ? ` The screen says: ${u.map((x) => `"${mask(x.replace(/\s+/g, ' '))}"`).join(' ')}` : '';
  };
  const takeNotes = () => { const n = notes.splice(0).join(' '); return n ? ` ${n}` : ''; };
  const countClick = (kind: string, name: string) => { clicks.push({ n: clicks.length + 1, at: new Date().toISOString(), kind, name, page: page.url() }); };

  // ---- finding things by their visible words (never by an id)
  type Loc = import('@playwright/test').Locator;
  interface Cand { role: string; name: string; around: string; loc: Loc }
  const aroundOf = (l: Loc) => l.evaluate((e) => { const r = (e as HTMLElement).closest('li, tr, [role=row], article, form, dialog, aside, section'); const t = ((r as HTMLElement | null)?.innerText ?? '').replace(/\s+/g, ' ').trim(); return t.slice(0, 70); }).catch(() => '');
  const nameOf = async (l: Loc, role: string, fallback: string) => { const s = await l.ariaSnapshot().catch(() => ''); const m = /^- \w+ "((?:[^"\\]|\\.)*)"/.exec(s.split('\n')[0] ?? ''); void role; return m ? m[1]!.replace(/\\"/g, '"') : fallback; };
  async function find(text: string, roles: readonly string[]): Promise<Cand[]> {
    for (const exact of [true, false]) {
      const out: Cand[] = [];
      for (const role of roles) {
        const loc = page.getByRole(role as never, { name: text, exact });
        const n = await loc.count().catch(() => 0);
        for (let i = 0; i < n; i++) { const el = loc.nth(i); if (await el.isVisible().catch(() => false)) out.push({ role, name: await nameOf(el, role, text), around: '', loc: el }); }
      }
      if (out.length) return out;
    }
    return [];
  }
  const describe = async (cs: Cand[]) => { const lines: string[] = []; for (const [i, c] of cs.entries()) { c.around = await aroundOf(c.loc); lines.push(`  ${i + 1}. ${c.role} "${short(c.name)}"${c.around ? ` (in: ${short(c.around, 60)})` : ''}`); } return lines.join('\n'); };
  async function pick(text: string, roles: readonly string[], nth: number | null, what: string): Promise<Cand> {
    const cs = await find(text, roles);
    if (!cs.length) throw new Plain(`I cannot find a ${what} called "${text}" on this screen. Use look to read the screen.`);
    if (cs.length > 1 && nth === null) throw new Plain(`More than one ${what} matches "${text}":\n${await describe(cs)}\nRun the command again with the number of the one you mean at the end, for example: click "${text}" 2`);
    const c = cs[(nth ?? 1) - 1];
    if (!c) throw new Plain(`There are only ${cs.length} matches for "${text}".`);
    return c;
  }
  const kindOf = (role: string) => (role === 'link' ? 'link' : role === 'checkbox' ? 'tick' : role === 'radio' ? 'choose' : 'press');
  const CLICKABLE = ['button', 'link', 'checkbox', 'radio', 'tab', 'menuitem', 'switch', 'option', 'treeitem'] as const;
  const FIELDS = ['textbox', 'searchbox', 'spinbutton', 'combobox'] as const;
  async function fieldByLabel(label: string, nth: number | null): Promise<Cand> {
    const seen: Cand[] = [];
    for (const exact of [true, false]) {
      const loc = page.getByLabel(label, { exact });
      const n = await loc.count().catch(() => 0);
      for (let i = 0; i < n; i++) { const el = loc.nth(i); if (await el.isVisible().catch(() => false)) seen.push({ role: 'field', name: label, around: '', loc: el }); }
      if (seen.length) break;
    }
    if (!seen.length) { const loc = page.getByPlaceholder(label); const n = await loc.count().catch(() => 0); for (let i = 0; i < n; i++) if (await loc.nth(i).isVisible().catch(() => false)) seen.push({ role: 'field', name: label, around: '', loc: loc.nth(i) }); }
    if (!seen.length) seen.push(...(await find(label, FIELDS)));
    if (!seen.length) throw new Plain(`I cannot find a box labelled "${label}" on this screen. Use look to read the screen.`);
    if (seen.length > 1 && nth === null) throw new Plain(`More than one box matches "${label}":\n${await describe(seen)}\nRun the command again with "#<number>" (in quotes) of the one you mean at the end, for example: type "${label}" "your words" "#2"`);
    return seen[(nth ?? 1) - 1] ?? seen[0]!;
  }

  // ---- the tester's commands
  const lastNum = (a: string[]) => (a.length && /^\d+$/.test(a[a.length - 1]!) ? Number(a.pop()) : null);
  async function doClick(a: string[]): Promise<string> {
    const nth = a.length > 1 ? lastNum(a) : null;
    const text = a.join(' ').trim();
    if (!text) throw new Plain('Say what to press, for example: click "Looks right".');
    const cs = await pick(text, CLICKABLE, nth, 'button, link or tick box').catch(async (e) => {
      if (!(e instanceof Plain) || !/cannot find/.test(e.message)) throw e;
      const t = page.getByLabel(text, { exact: false });   // a tick box or choice found by its label
      if (await t.count().catch(() => 0) === 1 && await t.first().isVisible().catch(() => false)) return { role: 'checkbox', name: text, around: '', loc: t.first() } as Cand;
      const g = page.getByText(text, { exact: true });
      if (await g.count().catch(() => 0) === 1 && await g.first().isVisible().catch(() => false)) return { role: 'press', name: text, around: '', loc: g.first() } as Cand;
      throw e;
    });
    if (await cs.loc.isDisabled().catch(() => false)) throw new Plain(`"${short(cs.name)}" is greyed out: it cannot be pressed yet. Use look to see why.`);
    const before = page.url();
    await cs.loc.click({ timeout: 8000 }).catch(async (e) => { if (/intercepts|not visible|not stable|Timeout/.test(String(e))) throw new Plain(`"${short(cs.name)}" cannot be pressed right now: something covers it, or it is not ready. Use look to see the screen.`); throw e; });
    countClick(kindOf(cs.role), cs.name);
    await settle();
    return `Pressed ${cs.role} "${short(cs.name)}".${before !== page.url() ? ` You are now on ${where()}.` : ''}${await screenSays()}${takeNotes()}`;
  }
  async function doType(a: string[]): Promise<string> {
    if (a.length < 2) throw new Plain('Say the box and the words: type "Your email" "name@company.test".');
    const nthArg = /^#\d+$/.test(a[a.length - 1] ?? '') && a.length > 2 ? Number(a.pop()!.slice(1)) : null;
    const label = a[0]!, text = unescape(a.slice(1).join(' '));
    const f = await fieldByLabel(label, nthArg);
    if (await f.loc.isDisabled().catch(() => false)) throw new Plain(`The box "${label}" cannot be typed into now.`);
    await f.loc.fill(text, { timeout: 8000 }).catch(async () => { await f.loc.click({ timeout: 4000 }); await page.keyboard.type(text); });
    await page.waitForTimeout(250);
    return `Typed into "${label}".${await screenSays()}${takeNotes()}`;
  }
  async function doChoose(a: string[]): Promise<string> {
    if (a.length < 2) throw new Plain('Say the list and the choice: choose "Your question" "Space and cut-off".');
    const label = a[0]!, option = a.slice(1).join(' ');
    const sel = page.getByLabel(label, { exact: false }).or(page.getByRole('combobox', { name: label }));
    const n = await sel.count().catch(() => 0);
    for (let i = 0; i < n; i++) {
      const el = sel.nth(i);
      if (!(await el.isVisible().catch(() => false))) continue;
      if ((await el.evaluate((e) => e.tagName).catch(() => '')) !== 'SELECT') continue;
      const opts = await el.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).label || o.textContent || ''));
      const hit = opts.find((o) => o.trim().toLowerCase() === option.toLowerCase()) ?? opts.find((o) => o.toLowerCase().includes(option.toLowerCase()));
      if (!hit) throw new Plain(`"${label}" has no choice called "${option}". Its choices are: ${opts.map((o) => `"${short(o.trim(), 50)}"`).join(', ')}.`);
      await el.selectOption({ label: hit }, { timeout: 8000 });
      countClick('select', `${label}: ${hit.trim()}`);
      await settle();
      return `Chose "${hit.trim()}" in "${label}".${await screenSays()}${takeNotes()}`;
    }
    // not a list: a group of choices (radio buttons, tabs): press the one named
    const radio = await find(option, ['radio', 'option', 'tab', 'menuitem']);
    if (radio.length === 1) { await radio[0]!.loc.click({ timeout: 8000 }); countClick(kindOf(radio[0]!.role), radio[0]!.name); await settle(); return `Chose "${short(radio[0]!.name)}".${await screenSays()}${takeNotes()}`; }
    throw new Plain(`I cannot find a list or a group of choices called "${label}" with the choice "${option}". Use look to read the screen.`);
  }
  async function doPress(a: string[]): Promise<string> {
    const key = a[0];
    if (!key || !/^[A-Za-z0-9+]{1,20}$/.test(key)) throw new Plain('Say one key, for example: press Enter, press Escape, press Tab.');
    const onButton = /^(Enter|Space| )$/.test(key) ? await page.evaluate(() => { const e = document.activeElement as HTMLInputElement | null; return !!e && (['BUTTON', 'A', 'SUMMARY'].includes(e.tagName) || (e.tagName === 'INPUT' && ['checkbox', 'radio', 'submit', 'button'].includes(e.type))); }).catch(() => false) : false;
    await page.keyboard.press(key);
    if (onButton) countClick('press', `key ${key}`);
    await settle();
    return `Pressed the ${key} key.${await screenSays()}${takeNotes()}`;
  }
  async function doUpload(a: string[]): Promise<string> {
    if (a.length < 2) throw new Plain('Say the button or box and the file: upload "Attach files" scanned-partner-quote.jpg');
    const file = a[a.length - 1]!, label = a.slice(0, -1).join(' ');
    if (file.includes('/') || file.includes('\\') || file.includes('..')) throw new Plain('Use only the name of a file from your file box (world files lists them).');
    const full = path.join(FILES, file);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new Plain(`There is no file called "${file}" in your file box. Run world files to see them.`);
    // a visible or hidden file box named by its label, else the one file box on the page, else press the named button and answer the file dialog
    const inputs = page.locator('input[type=file]');
    const labelled = page.getByLabel(label, { exact: false }).and(inputs);
    if (await labelled.count().catch(() => 0) === 1) await labelled.first().setInputFiles(full);
    else {
      const cs = await find(label, [...CLICKABLE]);
      if (cs.length === 1) {
        const chooser = page.waitForEvent('filechooser', { timeout: 4000 });
        await cs[0]!.loc.click({ timeout: 6000 });
        const fc = await chooser.catch(() => null);
        if (!fc) throw new Plain(`Pressing "${label}" did not ask for a file.`);
        await fc.setFiles(full);
        countClick(kindOf(cs[0]!.role), cs[0]!.name);
        await settle();
        return `Attached ${file}.${await screenSays()}${takeNotes()}`;
      }
      if (await inputs.count() === 1) await inputs.first().setInputFiles(full);
      else throw new Plain(`I cannot find where to attach a file called "${label}". Use look to read the screen.`);
    }
    countClick('press', `attach ${file}`);
    await settle();
    return `Attached ${file}.${await screenSays()}${takeNotes()}`;
  }
  async function doLook(a: string[]): Promise<string> {
    const pageNo = a[0] && /^\d+$/.test(a[0]) ? Number(a[0]) : 1;
    if (pageNo === 1 || !lastLook.length) {
      await settle();
      const raw = await page.locator('body').ariaSnapshot().catch(() => '');
      const lines: string[] = [];
      for (const l of raw.split('\n')) {
        if (/^\s*- \/url:/.test(l)) continue;
        const ph = /^(\s*)- \/placeholder: ?(.*)$/.exec(l);
        if (ph) { const t = ph[2]!.replace(/^"|"$/g, ''); if (t) lines.push(`${ph[1]}- (hint: ${t})`); continue; }
        lines.push(mask(l.replace(/ \[ref=\w+\]/g, '').replace(/ \[cursor=\w+\]/g, '')));
      }
      lastLook = lines;
    }
    const SIZE = 260, total = Math.max(1, Math.ceil(lastLook.length / SIZE));
    if (pageNo > total) throw new Plain(`There are only ${total} part(s) of this screen.`);
    const part = lastLook.slice((pageNo - 1) * SIZE, pageNo * SIZE);
    return [`Screen: ${where()}${total > 1 ? `   (part ${pageNo} of ${total}; look ${pageNo + 1} shows the next part)` : ''}`, ...part].join('\n');
  }
  async function doOpen(a: string[]): Promise<string> {
    const p = a[0] ?? '';
    if (!p.startsWith('/') || p.startsWith('//') || /^\/(api|__|_next)/.test(p) || /[\s\\]/.test(p)) throw new Plain('Open only a screen of the app, written as its address inside the app, for example /inbox or /customers.');
    const r = await page.goto(p, { timeout: 20_000 });
    await settle();
    if (r && r.status() >= 500) throw new Plain('That screen did not open (the app said it had a problem). Try again, or use the menu.');
    return `Opened ${where()}. Use look to read it.${takeNotes()}`;
  }
  async function doAs(a: string[]): Promise<string> {
    let email = a[0] ?? '', password = a[1] ?? '';
    const known = PEOPLE[email.toLowerCase().split('@')[0] ?? ''];
    if (known && (!email.includes('@') || email.toLowerCase() === known.email)) { email = known.email; password = password || known.password; }
    if (!email || !password) throw new Plain('Say who: as <email> <password>, with the email and password you were given.');
    await ctx.close().catch(() => undefined);
    ctx = await newCtx(); wire(ctx); page = await ctx.newPage(); wirePage(page);
    if (!(await signInOn(page, email, password))) {
      const says = (await screenSays()).replace(/^ The screen says: /, '');
      throw new Plain(`Signing in did not work.${says ? ` The screen says: ${says}` : ''}`);
    }
    await settle();
    return `Signed in as ${email}. You are on ${where()}.`;
  }

  // ---- the world: the other people
  const COMMON = 'rfq@e2e.test';
  const fileOf = (name: string | undefined) => {
    if (!name) return undefined;
    if (name.includes('/') || name.includes('..') || !fs.existsSync(path.join(FILES, name))) throw new Plain(`There is no file called "${name}" in the file box. Run world files to see them.`);
    const mime = /\.pdf$/i.test(name) ? 'application/pdf' : /\.jpe?g$/i.test(name) ? 'image/jpeg' : /\.png$/i.test(name) ? 'image/png' : 'application/octet-stream';
    return [{ filename: name, mime, bytes: fs.readFileSync(path.join(FILES, name)) }];
  };
  const flag = (a: string[], name: string) => { const i = a.findIndex((x) => x.startsWith(`--${name}=`)); if (i < 0) return undefined; return a.splice(i, 1)[0]!.slice(name.length + 3); };
  const FILE_NOTES: Record<string, string> = {
    'scanned-partner-quote.jpg': 'a photo of a printed rate quotation from Seaway Lines (an image, not text): Shanghai to Hamad, 40HC, USD 1,150 per container, 24 days',
    'partner-rate-sheet.pdf': 'a rate sheet as a PDF with text: Seaway Lines, Consol Express and Skyline Air Cargo, China to Qatar',
    'packing-list.pdf': 'a customer\'s packing list as a PDF with text: ceramic tiles, 18 tons',
    'customer-enquiry-scan.jpg': 'a photo of a printed enquiry from a customer (an image, not text)',
  };
  let arrivals = 0;
  /** The mail is delivered the way the worker takes a mailbox's mail (the real intake) AND is put in the fake provider's mailbox, so it shows in the mail list like real mail (same Message-ID). */
  async function arrive(box: string, m: { from: string; fromName?: string; subject: string; text: string; inReplyTo?: string | null; references?: string[]; attachments?: ReturnType<typeof fileOf> }) {
    const uid = 5000 + ++arrivals;
    const id = `SU5CT1g.1.${uid}`;   // an IMAP-style id (INBOX, UIDVALIDITY 1): the inbox links it to its RFQ through the identifier the intake keeps
    await fetch(`${API}/__e2e/inbox/add`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: box, id, subject: m.subject, from: m.from, fromName: m.fromName, text: m.text, inReplyTo: m.inReplyTo ?? undefined, references: m.references, threadId: m.inReplyTo ? `t-${m.inReplyTo}` : undefined }) });
    const r = await deliver(box, { from: m.from, fromName: m.fromName, to: [box], subject: m.subject, text: m.text, messageId: `<${id}@e2e.test>`, inReplyTo: m.inReplyTo ?? null, references: m.references ?? [], attachments: m.attachments });
    if (r.rfqId) await withDb(async (c) => { await c.query(`UPDATE rfq_mail_ref SET provider_id = $1 WHERE rfq_id = $2 AND provider_id LIKE 'e2e-inbox-%'`, [`1:${uid}`, r.rfqId]); });
    return r;
  }
  const lastOut = async (to: string) => { const all = await outbox(); return [...all].reverse().find((m) => m.to.map((x) => x.toLowerCase()).includes(to.toLowerCase())); };
  const partnerEmail = async (name: string) => { const r = await withDb((c) => c.query(`SELECT name, emails FROM freight_partner`)); const hit = r.rows.find((x) => (x.name as string).toLowerCase().includes(name.toLowerCase())); if (!hit) throw new Plain(`There is no partner called "${name}". The partners are: ${r.rows.map((x) => x.name).join(', ')}.`); return (hit.emails as string[])[0]!; };
  async function world(a: string[]): Promise<string> {
    const sub = a.shift();
    if (sub === 'files') return `Your file box (use the name with upload, or at the end of a world command):\n${fs.readdirSync(FILES).filter((f) => !f.startsWith('.') && !f.endsWith('.ts')).sort().map((f) => `  ${f}: ${FILE_NOTES[f] ?? 'a sample file'}`).join('\n')}`;
    if (sub === 'mail-in') {
      const to = flag(a, 'to') === 'sara' ? 'sara@e2e.test' : COMMON;
      const [from, subject, body, att] = a;
      if (!from || !subject || !body) throw new Plain('Say who writes, the subject and the words: world mail-in <from> <subject> <body> [file]');
      if (!/^[^@\s]+@[^@\s]+$/.test(from)) throw new Plain('The sender must be an email address.');
      const r = await arrive(to, { from, fromName: from.split('@')[0]!.replace(/[._-]+/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()), subject, text: unescape(body), attachments: fileOf(att) });
      entries.at(-1)!.error = `delivered: ${r.outcome} ${r.reference ?? ''} ${r.reason ?? ''}`.trim();
      return `The mail from ${from} has arrived in ${to === COMMON ? 'the common mailbox' : 'Sara\'s mailbox'}. Look in your inbox (press Refresh there).`;
    }
    if (sub === 'partner-reply') {
      const [partner, text, att] = a;
      if (!partner || !text) throw new Plain('Say the partner and the words: world partner-reply <partner> <text> [file]');
      const email = await partnerEmail(partner);
      const sent = await lastOut(email);
      if (!sent) throw new Plain(`Nothing has been sent to ${partner} yet, so there is nothing for them to answer. Send the request to them first.`);
      const r = await arrive(sent.from, { from: email, fromName: partner, subject: `Re: ${sent.subject}`, text: unescape(text), inReplyTo: sent.messageId, references: sent.messageId ? [sent.messageId] : [], attachments: fileOf(att) });
      entries.at(-1)!.error = `delivered: ${r.outcome} ${r.reason ?? ''}`.trim();
      return `${partner} has answered by mail. Look at the RFQ again (press Refresh in the inbox, or come back to the window).`;
    }
    if (sub === 'customer-reply') {
      const [who, text, att] = a;
      if (!who || !text) throw new Plain('Say the customer and the words: world customer-reply <customer email> <text> [file]');
      const sent = await lastOut(who);
      if (!sent) throw new Plain('Nothing has been sent to that customer yet, so there is nothing for them to answer.');
      const r = await arrive(COMMON, { from: who, subject: `Re: ${sent.subject}`, text: unescape(text), inReplyTo: sent.messageId, references: sent.messageId ? [sent.messageId] : [], attachments: fileOf(att) });
      entries.at(-1)!.error = `delivered: ${r.outcome} ${r.reason ?? ''}`.trim();
      return 'The customer has answered by mail. Look in your inbox (press Refresh there).';
    }
    if (sub === 'colleague-answer') {
      const [who, text] = a;
      if (!who || !text) throw new Plain('Say the colleague and the words: world colleague-answer <colleague> <text>');
      const email = who.includes('@') ? who : (await withDb((c) => c.query(`SELECT email FROM app_user WHERE lower(display_name) LIKE $1 OR lower(email) LIKE $1`, [`%${who.toLowerCase()}%`]))).rows[0]?.email as string | undefined;
      if (!email) throw new Plain(`There is no colleague called "${who}".`);
      const sent = await lastOut(email);
      if (!sent) throw new Plain(`No question has been sent to ${who} yet, so there is nothing to answer.`);
      const r = await arrive(sent.from, { from: email, fromName: who, subject: `Re: ${sent.subject}`, text: unescape(text), inReplyTo: sent.messageId, references: sent.messageId ? [sent.messageId] : [] });
      entries.at(-1)!.error = `delivered: ${r.outcome} ${r.reason ?? ''}`.trim();
      return `${who} has answered by mail. Look at the RFQ again.`;
    }
    if (sub === 'whatsapp-in') {
      const name = flag(a, 'name');
      const [number, text] = a;
      if (!number || !text || !/^\d{8,15}$/.test(number)) throw new Plain('Say the customer\'s number (digits only) and the words: world whatsapp-in <number> <text>');
      const r = await meta.inbound({ phoneNumberId: LINE.phoneNumberId, from: number, text: unescape(text), profileName: name ?? `Customer ${number.slice(-4)}` });
      if (r.webhook.status !== 200) throw new Plain('The message did not reach the company\'s WhatsApp line.');
      return `The customer ${number} has written on WhatsApp. Look in your inbox (press Refresh there; a chat may take a few seconds to appear).`;
    }
    if (sub === 'whatsapp-phone') {
      const number = a[0];
      if (!number) throw new Plain('Say the customer\'s number: world whatsapp-phone <number>');
      const msgs = await meta.outbox({ phoneNumberId: LINE.phoneNumberId, to: number });
      if (!msgs.length) return `Nothing has reached the phone of ${number} yet.`;
      return `On the phone of ${number}:\n${msgs.map((m, i) => `  ${i + 1}. ${m.type === 'template' ? 'a message from the company' : m.type === 'interactive' ? 'a message' : 'a message'}${m.document ? ` with the file ${m.document.filename}` : ''}${m.text ? `: "${short(m.text, 200)}"` : ''}${m.buttons.length ? ` [buttons: ${m.buttons.map((b) => b.title).join(' | ')}]` : ''}`).join('\n')}`;
    }
    if (sub === 'whatsapp-tap') {
      const [number, title] = a;
      if (!number || !title) throw new Plain('Say the number and the button: world whatsapp-tap <number> <button words>');
      const msgs = (await meta.outbox({ phoneNumberId: LINE.phoneNumberId, to: number })).filter((m) => m.buttons.length);
      const m = msgs.at(-1), b = m?.buttons.find((x) => x.title.toLowerCase() === title.toLowerCase());
      if (!m || !b) throw new Plain('The customer has no message with that button on their phone.');
      await meta.inbound({ phoneNumberId: LINE.phoneNumberId, from: number, type: 'interactive', buttonId: b.id, title: b.title, context: m.wamid });
      return `The customer pressed "${b.title}" on their phone.`;
    }
    if (sub === 'state') return worldState(a);
    throw new Plain('The world commands are: mail-in, partner-reply, customer-reply, colleague-answer, whatsapp-in, whatsapp-phone, whatsapp-tap, files.');
  }

  // ---- the main session's checks (never given to the tester)
  async function findRfq(key: string): Promise<{ id: string; reference: string } | null> {
    return withDb(async (c) => {
      const byRef = (await c.query(`SELECT id, reference FROM rfq WHERE reference = $1`, [key])).rows[0];
      if (byRef) return byRef;
      return (await c.query(`SELECT id, reference FROM rfq WHERE thread_subject ILIKE $1 ORDER BY created_at DESC LIMIT 1`, [`%${key}%`])).rows[0]
        ?? (await c.query(`SELECT r.id, r.reference FROM rfq r JOIN wa_message m ON m.rfq_id = r.id WHERE m.id::text = $1 OR r.reference = $1 LIMIT 1`, [key]).catch(() => ({ rows: [] }))).rows[0] ?? null;
    });
  }
  async function stateOf(id: string) {
    const mails = await outbox();
    return withDb(async (c) => {
      const q = async (sql: string, p: unknown[] = []) => (await c.query(sql, p).catch((e: Error) => ({ rows: [{ error: e.message.slice(0, 120) }] }))).rows;
      const rfq = (await q(`SELECT r.reference, r.status, r.stage, r.source, r.thread_subject, r.goods, r.incoterm, c.name AS customer, c.name_confirmed AS customer_confirmed, u.email AS assignee FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id LEFT JOIN app_user u ON u.id = r.assignee_id WHERE r.id = $1`, [id]))[0] as Record<string, any>;
      const lanes = await q(`SELECT seq, mode, origin_text, dest_text, origin_locode, dest_locode, equipment FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [id]);
      const quotes = await q(`SELECT version, status, sell_amount, valid_until, sent_at, replaced_by_version FROM customer_quote WHERE rfq_id = $1 ORDER BY version`, [id]);
      const outcome = await q(`SELECT outcome, how, reason_code, reopened_at FROM rfq_outcome WHERE rfq_id = $1 ORDER BY recorded_at`, [id]);
      const booking = await q(`SELECT generation, protection_answer, reply_read_at IS NOT NULL AS partner_reply_read, confirmed_at IS NOT NULL AS booking_confirmed, confirmed_how, cancelled_at IS NOT NULL AS cancelled FROM booking_leg WHERE rfq_id = $1`, [id]);
      const asked = await q(`SELECT kind, status, to_addrs FROM rfq_message WHERE rfq_id = $1 ORDER BY created_at`, [id]);
      const partnerQuotes = await q(`SELECT p.name AS partner, q.total_amount, q.unit_amount, q.currency, q.source, q.status FROM partner_quote q JOIN freight_partner p ON p.id = q.partner_id WHERE q.rfq_id = $1`, [id]);
      const colleague = await q(`SELECT template, to_addr, asked_at IS NOT NULL AS sent, replied_at IS NOT NULL AS replied, answer_text IS NOT NULL AS answered FROM colleague_question WHERE rfq_id = $1`, [id]);
      const timeline = (await q(`SELECT kind FROM timeline_event WHERE rfq_id = $1 ORDER BY at`, [id])).map((x) => x.kind as string);
      const wa = await q(`SELECT m.direction, m.sorted FROM wa_message m WHERE m.rfq_id = $1 ORDER BY m.created_at`, [id]);
      const refMails = mails.filter((m) => m.subject.includes(rfq?.reference ?? '\u0000')).map((m) => ({ to: m.to.join(','), subject: m.subject, files: m.attachments.map((x) => x.filename) }));
      return { rfq, lanes, quotes, outcome, booking, asked, partnerQuotes, colleague, wa, timeline, mailsSentOut: refMails };
    });
  }
  async function worldState(a: string[]): Promise<string> {
    const what = a.shift();
    if (what === 'outbox') return JSON.stringify((await outbox()).map((m) => ({ to: m.to, subject: m.subject, files: m.attachments.map((x) => x.filename) })), null, 1);
    if (what !== 'rfq' || !a[0]) throw new Plain('world state rfq <reference or a word of its subject>  |  world state outbox');
    const r = await findRfq(a.join(' '));
    if (!r) return `no RFQ found for "${a.join(' ')}"`;
    return JSON.stringify(await stateOf(r.id), null, 1);
  }
  type Check = [string, boolean, string?];
  async function verify(name: string): Promise<string> {
    const num = /(\d{1,2})$/.exec(name)?.[1]?.padStart(2, '0');
    if (!num) throw new Plain('verify job-01 ... job-10');
    const N = Number(num);
    const token = `job-${num}`;
    const checks: Check[] = [];
    let id: string | null = null, st: Awaited<ReturnType<typeof stateOf>> | null = null;
    if (N === 9) id = await withDb(async (c) => ((await c.query(`SELECT rfq_id FROM wa_message WHERE rfq_id IS NOT NULL ORDER BY created_at DESC LIMIT 1`)).rows[0]?.rfq_id as string | undefined) ?? null);
    else if (N === 10) id = null;
    else id = (await findRfq(`[${token}]`))?.id ?? null;
    if (N === 10) {
      const rfqs = await withDb(async (c) => (await c.query(`SELECT reference, thread_subject, source FROM rfq WHERE thread_subject ILIKE '%(make en)%' OR thread_subject ILIKE '%(not for us en)%' OR thread_subject ILIKE '%(stored en)%' OR thread_subject ILIKE '%(quiet en)%'`)).rows);
      const dismissed = await withDb(async (c) => (await c.query(`SELECT count(*)::int AS n FROM possible_dismissal`)).rows[0]?.n as number);
      checks.push(['an RFQ was made from a Possible RFQ mail (the "make en" one)', rfqs.some((x) => /make en/.test(x.thread_subject ?? '')), JSON.stringify(rfqs)]);
      checks.push(['a Possible RFQ mail was marked "Not for us" (a dismissal is kept)', dismissed >= 1, `dismissals: ${dismissed}`]);
      checks.push(['the "not for us" mail did NOT become an RFQ', !rfqs.some((x) => /not for us en/.test(x.thread_subject ?? ''))]);
      return report(name, checks, { rfqs, dismissed });
    }
    if (!id) { checks.push([`an RFQ for ${token} exists`, false, 'none found']); return report(name, checks, null); }
    st = await stateOf(id);
    const sent = st.quotes.filter((q) => q.status === 'sent' || q.status === 'accepted' || q.status === 'replaced');
    checks.push(['an RFQ exists', true, st.rfq.reference]);
    if (N !== 8 && N !== 5 && N !== 10) checks.push(['a quotation was sent (status sent)', st.quotes.some((q) => q.status === 'sent'), JSON.stringify(st.quotes)]);
    if (N !== 8 && N !== 10) checks.push([N === 9 ? 'the partner request left through the door (the quotation goes on WhatsApp, not by mail)' : 'mail left through the door for the RFQ (partner request and quotation)', st.mailsSentOut.length >= (N === 9 ? 1 : 2), `${st.mailsSentOut.length} mails`]);
    if (N === 1) checks.push(['the customer is the known one (Al Noor Trading)', st.rfq.customer === 'Al Noor Trading', st.rfq.customer]);
    if (N === 2) checks.push(['the customer is a NEW one (not Al Noor Trading) with its name confirmed', st.rfq.customer !== 'Al Noor Trading' && st.rfq.customer_confirmed === true, `${st.rfq.customer} confirmed=${st.rfq.customer_confirmed}`]);
    if (N === 3) checks.push(['a partner price was made from the scanned reply', st.partnerQuotes.length >= 1, JSON.stringify(st.partnerQuotes)]);
    if (N === 4) checks.push(['a second version of the quotation was sent and the first marked replaced', st.quotes.length >= 2 && st.quotes.some((q) => q.version >= 2 && q.status === 'sent') && st.quotes.some((q) => q.version === 1 && q.replaced_by_version != null), JSON.stringify(st.quotes)]);
    if (N === 5) {
      checks.push(['the quotation was sent', sent.length >= 1, JSON.stringify(st.quotes)]);
      checks.push(['the RFQ is won', st.rfq.status === 'won' || st.outcome.some((o) => o.outcome === 'won' && !o.reopened_at), JSON.stringify(st.outcome)]);
      checks.push(['a booking confirmation was sent to the partner', st.booking.some((b) => b.booking_confirmed), JSON.stringify(st.booking)]);
      checks.push(['a hand-over document was made (timeline: handover.operations or handover.accounts)', st.timeline.some((k) => /^handover\./.test(k)), st.timeline.filter((k) => /^(booking|handover|rfq\.won)/.test(k)).join(',')]);
    }
    if (N === 6) checks.push(['the RFQ is a part-container (LCL) one', st.lanes.some((l) => l.mode === 'LCL'), JSON.stringify(st.lanes)]);
    if (N === 7) checks.push(['the RFQ is an air one', st.lanes.some((l) => l.mode === 'AIR'), JSON.stringify(st.lanes)]);
    if (N === 8) {
      checks.push(['a question to a colleague was sent', st.colleague.some((x) => x.sent), JSON.stringify(st.colleague)]);
      checks.push(['the colleague replied and the answer was entered', st.colleague.some((x) => x.answered), JSON.stringify(st.colleague)]);
    }
    if (N === 9) {
      checks.push(['the chat made an RFQ whose source is WhatsApp', st.wa.length >= 1, JSON.stringify(st.wa)]);
      const phones = await meta.outbox({ phoneNumberId: LINE.phoneNumberId });
      checks.push(['the quotation reached the customer\'s phone (with a PDF)', phones.some((m) => !!m.document), `${phones.length} messages to phones`]);
      checks.push(['the quotation is marked sent', st.quotes.some((q) => q.status === 'sent'), JSON.stringify(st.quotes)]);
    }
    return report(name, checks, st);
  }
  function report(name: string, checks: Check[], detail: unknown): string {
    verifyResult = { checks: checks.map(([what, ok, info]) => ({ what, ok, info })), detail };
    saveRecord();
    return [`VERIFY ${name}: ${checks.every((c) => c[1]) ? 'ALL PASSED' : 'SOMETHING FAILED'}`, ...checks.map(([what, ok, info]) => `  ${ok ? 'PASS' : 'FAIL'}  ${what}${info ? `   [${short(info, 300)}]` : ''}`)].join('\n');
  }

  // ---- one command at a time
  const handle = async (argv: string[]): Promise<{ ok: boolean; out: string }> => {
    const [cmd, ...rest] = argv;
    const t0 = Date.now();
    const entry: Entry = { i: entries.length + 1, ms: t0 - jobStart, cmd: argv, ok: true, out: '', page: '', clicks: clicks.length };
    entries.push(entry);
    let out = '';
    if (cmd !== 'look') lastLook = [];   // round 5.4: `look 2` after any other command reads the screen as it is now, never the part kept from before the act
    try {
      switch (cmd) {
        case 'open': out = await doOpen(rest); break;
        case 'look': out = await doLook(rest); break;
        case 'click': out = await doClick(rest); break;
        case 'type': out = await doType(rest); break;
        case 'choose': out = await doChoose(rest); break;
        case 'press': out = await doPress(rest); break;
        case 'upload': out = await doUpload(rest); break;
        case 'as': out = await doAs(rest); break;
        case 'world': out = await world(rest); break;
        case 'clicks': out = clicks.length ? `${clicks.length} click${clicks.length === 1 ? '' : 's'} so far (opening a screen by its address and typing are not counted):\n${clicks.map((c) => `  ${c.n}. ${c.kind} "${short(c.name, 60)}" (on ${maskUrl(c.page)})`).join('\n')}` : '0 clicks so far.'; break;
        case 'reset-clicks': { const n = clicks.length; clicks = []; out = `The click count was ${n}; it is now 0.`; break; }
        case 'shot': throw new Plain('Screenshots are not available. Use look: it gives the whole screen as text.');
        // ---- the main session
        case 'job': {
          saveRecord();
          job = rest[0] ?? 'adhoc'; jobStart = Date.now(); clicks = []; entries = [entry]; entry.ms = 0; verifyResult = null; lastLook = [];
          await ctx.close().catch(() => undefined);
          ctx = await newCtx(); wire(ctx); page = await ctx.newPage(); wirePage(page);
          out = `Job ${job} started: a fresh browser (nobody signed in), click count 0, a new record at ${path.join(RUNS, `${job}.json`)}.`; break;
        }
        case 'verify': out = await verify(rest[0] ?? ''); break;
        case 'record': out = fs.readFileSync(path.join(RUNS, `${job}.json`), 'utf8'); break;
        case 'status': out = `up; job ${job}; ${clicks.length} clicks; ${entries.length} commands; at ${where()}`; break;
        case 'stop': setTimeout(() => void shutdown(), 200); out = 'stopping'; break;
        default: throw new Plain(`I do not know the command "${cmd ?? ''}". The commands are: open, look, click, type, choose, press, upload, clicks, reset-clicks, shot, as, world.`);
      }
    } catch (e) {
      entry.ok = false;
      entry.error = `${entry.error ? `${entry.error}; ` : ''}${e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 600) : String(e)}`;
      out = plainError(e);
    }
    entry.out = out.slice(0, 6000);
    entry.page = page.url();
    entry.clicks = clicks.length;
    entry.pageClicks = ['click', 'choose', 'upload', 'press'].includes(cmd ?? '') ? await pageClicks() : undefined;
    if (['click', 'choose', 'upload', 'press'].includes(cmd ?? '')) { const l = await pageClickList(); const last = clicks.at(-1); if (last && l.length) last.inPage = l.at(-1); }
    saveRecord();
    return { ok: entry.ok, out: cmd === 'look' || cmd === 'world' || !entry.ok ? out : out };
  };
  let chain: Promise<unknown> = Promise.resolve();
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      chain = chain.then(async () => {
        try { const { argv } = JSON.parse(body) as { argv: string[] }; const r = await handle(argv); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r)); }
        catch { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, out: 'That did not work.' })); }
      });
    });
  });
  let closing = false;
  async function shutdown() {
    if (closing) return; closing = true;
    saveRecord();
    server.close();
    await browser.close().catch(() => undefined);
    stopStack();
    await new Promise((r) => setTimeout(r, 6000));
    const admin = new pgm.Client({ connectionString: process.env.E2E_ADMIN_URL ?? `postgres://postgres:postgres@127.0.0.1:${PG_PORT}/postgres` });
    await admin.connect().then(async () => { await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`); await admin.end(); }).catch(() => undefined);
    process.exit(0);
  }
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(s, () => void shutdown());
  server.listen(CTL_PORT, '127.0.0.1', () => console.log(`GUI DRIVER UP: control port ${CTL_PORT}, the app at ${ORIGIN}, records in ${RUNS}`));
}

// run only when this file is the program (not when a test imports it)
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const argv = process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--'));
  if (argv[0] === 'serve') await serve();
  else if (!argv.length) console.log(`Commands: ${TESTER_COMMANDS.join(', ')}`);
  else process.exit(await client(argv));
}
void spawnSync;
