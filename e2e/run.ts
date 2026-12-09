// Browser tests (Playwright, English and Arabic) against a real stack: its own Postgres database (spot_e2e), the API, the
// worker and the built web app. Nothing is mocked; no model is called (LLM_MODE=replay).
//   pnpm test:browser                  builds the web app, creates and migrates the database, seeds it, starts everything, runs the specs
//   E2E_SKIP_BUILD=1 pnpm test:browser reuse the last web build
//   pnpm test:browser -- --headed      extra arguments go to Playwright
//   pnpm test:browser -- shell.spec.ts a spec named by hand runs in BOTH languages; with no spec, English runs everything and Arabic only the short check in e2e/arabic-check.json (W7); E2E_AR=all forces the whole suite in Arabic too
// Needs: the Spot containers (pnpm infra:up), and Chrome (or CI's Chromium).
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import pg from 'pg';
import { DEV_ONLY_ENV } from '../tools/dev/dev-env.ts';
import { keepAwake } from '../tools/dev/keep-awake.ts';

keepAwake();   // a long browser run must not be slept under

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
// Other ports with E2E_API_PORT / E2E_WEB_PORT when something of yours already listens on these (a dev server): the specs read WEB_ORIGIN and API_URL, set below from these.
const ports = { api: Number(process.env.E2E_API_PORT ?? 4110), web: Number(process.env.E2E_WEB_PORT ?? 3110) };
// A second API and web with two-step sign-in ENFORCED (the main stack waives it for the seeded logins): only the first-sign-in spec uses it. Same database, other ports (+30: +20 would be 4190 for the default 4170, a port fetch refuses).
const strict = { api: ports.api + 30, web: ports.web + 30 };
const pgPort = process.env.PG_PORT ?? '5442';
const dbName = process.env.E2E_DB ?? 'spot_e2e';   // another name lets two runs share one server
const dbUrl = (user: string) => `postgres://${user}:${user}@127.0.0.1:${pgPort}/${dbName}`;
export const E2E_ENV: Record<string, string> = {
  DATABASE_OWNER_URL: dbUrl('spot_owner'), DATABASE_URL: dbUrl('spot_app'),
  REDIS_URL: `redis://127.0.0.1:${process.env.REDIS_PORT ?? 6389}/${process.env.E2E_REDIS_DB ?? 5}`,   // E2E_REDIS_DB: another queue database when two runs share one Redis (with E2E_DB and the ports)
  LLM_MODE: 'replay', ANTHROPIC_API_KEY: '',
  MFA_KEY: Buffer.alloc(32, 5).toString('base64'), MAIL_TOKEN_KEY: Buffer.alloc(32, 6).toString('base64'), LEARNING_KEY: Buffer.alloc(32, 8).toString('base64'),
  FILE_KEY: Buffer.alloc(32, 15).toString('base64'),   // round 5.2: every stored file is sealed (no FILE key: the API and the worker keep no files)
  API_PORT: String(ports.api), WEB_PORT: String(ports.web), HOST: '127.0.0.1',
  API_URL: `http://127.0.0.1:${ports.api}`, WEB_ORIGIN: `http://127.0.0.1:${ports.web}`,
  INTERNAL_PROXY_SECRET: 'e2e-proxy-secret-0123456789abcdef',   // `next start` runs as production: the web service refuses to start without it
  COOKIE_INSECURE_DEV: '1', NEXT_TELEMETRY_DISABLED: '1', TZ: 'UTC', SIGNIN_LIMIT_PER_10_MIN: '2000', SPOT_RATE_LIMIT_SCALE: '20',   // one address signs in and acts far more often than a person (apps/api/src/common/rate-limit.guard.ts)
  // files go to the Spot MinIO container (its development credentials, as in .env.example), in a bucket of their own, so a seeded file can be downloaded in the browser
  S3_ENDPOINT: `http://127.0.0.1:${process.env.S3_PORT ?? 4576}`, S3_REGION: 'me-central-1', S3_BUCKET: 'spot-e2e', S3_ACCESS_KEY: 'spot-dev', S3_SECRET_KEY: 'spot-dev-secret',
  E2E_FAKE_VISION: '1',   // "Read an image" gets a canned reading (no model is called): only this stack sets it
  E2E_FAKE_MAIL: '1',   // a seeded mail's attachment is answered from memory (no mailbox is contacted): only this stack sets it
  E2E_FAKE_MOOD: '1',   // a customer's mood is read by a fixed rule (an "urgent" sentence is the urgent label), no model is called: only this stack sets it
  E2E_FAKE_AQEEL: '1',   // Aqeel plans a few fixed sentences from memory (no model is called): only this stack sets it
  E2E_FAKE_SIGNOFF_PASSED: '1',   // round 5.0: the WhatsApp lines' switch-on gate stands passed, so the specs can switch a line on (apps/api/src/modules/whatsapp/signoff-gate.ts): only this stack sets it
  SPOT_TEST_SKIP_STAFF_MFA: '1',   // the Admin and the Owner must set up two-step sign-in; the seed's logins skip it (refused in production). A spec about it unsets it for itself.
  STRICT_WEB_ORIGIN: `http://127.0.0.1:${strict.web}`,   // the strict stack's address, for the spec that needs it
  // the consent round trip ("Allow MARSA to manage this mailbox") runs the real start and callback against a fake Microsoft sign-in page and token endpoint inside the e2e API (apps/api/src/modules/inbox/fake-inbox.ts)
  MICROSOFT_CLIENT_ID: 'e2e-client', MICROSOFT_CLIENT_SECRET: 'e2e-secret', MICROSOFT_REDIRECT_URI: `http://127.0.0.1:${ports.api}/mailboxes/microsoft/callback`,
  MICROSOFT_AUTH_URL: `http://127.0.0.1:${ports.api}/__e2e/ms/authorize`, MICROSOFT_TOKEN_URL: `http://127.0.0.1:${ports.api}/__e2e/ms/token`, MICROSOFT_API_BASE: `http://127.0.0.1:${ports.api}/__e2e/ms`,
  E2E_FAKE_SEND: '1',   // the send door keeps mail in memory (GET /__e2e/outbox) instead of sending: only this stack sets it
  // the worker's test inbox (apps/worker/src/e2e-inbox.ts): a mail posted there goes through the real intake as a mailbox poll would; only this stack sets it
  E2E_INBOX_PORT: String(ports.api + 7), E2E_INBOX_URL: `http://127.0.0.1:${ports.api + 7}`,
  TRUSTED_AUTH_SERVERS: 'mx.e2e.test',   // the Authentication-Results the test mails carry are believed only from this server name, as a company names its own mail server
  // the WhatsApp lines (rounds 4.3 to 4.5): test keys for their sealed text, numbers and secrets. Meta is the META STAND-IN (tools/dev/meta-standin, started below on its own port): the API and the worker
  // talk to it through the real Graph doors (WA_GRAPH_BASE, taken outside production only) and may download files from its host (WA_MEDIA_HOSTS); nothing leaves the machine. The Admin connects each line
  // on the connection screen with the stand-in's ids and secrets; the specs drive the stand-in (META_STANDIN_URL: inbound messages, taps, template events) and read what MARSA sent from its outbox.
  WA_TOKEN_KEY: Buffer.alloc(32, 12).toString('base64'), WA_PHONE_KEY: Buffer.alloc(32, 13).toString('base64'), WORKER_WA_SECONDS: '2',
  META_STANDIN_PORT: String(ports.api + 8), META_STANDIN_URL: `http://127.0.0.1:${ports.api + 8}`, WA_GRAPH_BASE: `http://127.0.0.1:${ports.api + 8}/v27.0`, WA_MEDIA_HOSTS: `127.0.0.1:${ports.api + 8}`,
  WA_WEBHOOK_BASE: `http://127.0.0.1:${ports.api}`,
};
// A developer's shell setting never reaches the stack: each dev-only variable is blanked unless set here on purpose.
const env = { ...process.env, ...Object.fromEntries(DEV_ONLY_ENV.filter((k) => !(k in E2E_ENV)).map((k) => [k, ''])), ...E2E_ENV };
const logs = process.env.E2E_LOGS ?? path.join(root, 'e2e/.logs');   // E2E_LOGS and E2E_STATE: a second runner at the same time keeps its own logs and process record (it must not sweep the first one's processes)
fs.mkdirSync(logs, { recursive: true });

/*
 * HOUSEKEEPING: the runner starts a handful of servers (api, web, worker, and a second api and web for the first-sign-in spec) and must never leave one behind. How, in six lines:
 *  1. Before anything else it checks every port it will use is free and, if not, stops at once naming the port and the process; it never kills a process it did not start.
 *  2. Every process it starts (also Playwright and the build steps) gets its OWN PROCESS GROUP, so one signal reaches pnpm and the real server under it, and Playwright's browsers.
 *  3. A normal end, a failed run, an exception, SIGINT, SIGTERM and SIGHUP all end in stopAll(): SIGTERM to each group, a few seconds' grace, then SIGKILL; steps run asynchronously so a signal is never held back.
 *  4. SIGKILL cannot be caught, so a WATCHDOG (a tiny detached node process) polls this runner's pid and, when it is gone, kills every recorded group the same way; it exits when the record is removed.
 *  5. The record (e2e/.run-state.json) also holds each child's pid, group and start time: if even the watchdog was killed, the NEXT start stops only those recorded processes after checking each one
 *     still has the E2E_* environment it was started with (so a reused pid is never touched).
 *  6. Test: tools/dev/test-e2e-cleanup.sh starts the runner on spare ports, kills it by SIGTERM and by SIGKILL, and asserts the ports are free and no E2E_FAKE_* process is left.
 */
const STATE = process.env.E2E_STATE ?? path.join(root, 'e2e/.run-state.json');
interface Rec { name: string; pid: number; pgid: number; started: string }
const recs: Rec[] = [];
const children: ChildProcess[] = [];
const sleepSync = (ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const ps = (args: string[]) => spawnSync('ps', args, { encoding: 'utf8' }).stdout.trim();
const startedAt = (pid: number) => ps(['-o', 'lstart=', '-p', String(pid)]);
const alive = (pid: number) => { try { process.kill(pid, 0); return ps(['-o', 'stat=', '-p', String(pid)]).startsWith('Z') === false; } catch { return false; } };
const groupAlive = (pgid: number) => { try { process.kill(-pgid, 0); return true; } catch { return false; } };
/** The environment of a running process (macOS: `ps eww`; Linux: /proc), to tell that it is one of ours. */
function envOf(pid: number): string {
  try { return fs.readFileSync(`/proc/${pid}/environ`, 'utf8').replace(/\0/g, ' '); } catch { /* not Linux */ }
  return ps(['eww', '-o', 'command=', '-p', String(pid)]);
}
const writeState = () => fs.writeFileSync(STATE, JSON.stringify({ runner: process.pid, runnerStarted: startedAt(process.pid), children: recs }, null, 1));
function killGroups(list: Rec[], graceMs = 5000) {
  for (const r of list) { try { process.kill(-r.pgid, 'SIGTERM'); } catch { /* already gone */ } }
  for (let waited = 0; waited < graceMs && list.some((r) => groupAlive(r.pgid)); waited += 100) sleepSync(100);
  for (const r of list) { try { process.kill(-r.pgid, 'SIGKILL'); } catch { /* already gone */ } }
}
let stopped = false;
function stopAll() {
  if (stopped) return;
  stopped = true;
  killGroups(recs);
  try { fs.unlinkSync(STATE); } catch { /* none */ }   // the watchdog leaves when the record is gone
}
// The watchdog survives SIGKILL of the runner: it kills the recorded groups when the runner's pid is gone (or a zombie).
const WATCHDOG = `
const fs = require('fs'), cp = require('child_process');
const runner = Number(process.argv[1]), file = process.argv[2], log = process.argv[3];
const say = (m) => { try { fs.appendFileSync(log, new Date().toISOString() + ' watchdog(' + process.pid + ') for ' + runner + ': ' + m + '\\n'); } catch {} };
const gone = () => { try { process.kill(runner, 0); } catch { return true; } return cp.spawnSync('ps', ['-o', 'stat=', '-p', String(runner)], { encoding: 'utf8' }).stdout.trim().startsWith('Z'); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mine = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
(async () => {
  say('started');
  for (;;) {
    await sleep(1000);
    const st = mine();
    if (!st || st.runner !== runner) { say('record removed or not ours: leaving'); return; }
    if (!gone()) continue;
    say('runner is gone: stopping ' + st.children.map((c) => c.name + ':' + c.pgid).join(' '));
    for (const c of st.children) { try { process.kill(-c.pgid, 'SIGTERM'); } catch {} }
    await sleep(3000);
    for (const c of st.children) { try { process.kill(-c.pgid, 'SIGKILL'); } catch {} }
    try { fs.unlinkSync(file); } catch {}
    say('done');
    return;
  }
})();`;
function startWatchdog() {
  const w = spawn(process.execPath, ['-e', WATCHDOG, String(process.pid), STATE, path.join(logs, 'watchdog.log')], { detached: true, stdio: 'ignore' });
  w.unref();
}
/** Stops the processes an earlier run recorded and left behind (killed with SIGKILL, and its watchdog too): only those, only while each still has the E2E_* environment it was started with. */
function sweepStale() {
  let st: { children: Rec[] } | null = null;
  try { st = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return; }
  const ours = (st?.children ?? []).filter((c) => alive(c.pid) && startedAt(c.pid) === c.started && /E2E_FAKE_|E2E_INBOX_PORT=/.test(envOf(c.pid)));
  if (ours.length) { console.error(`Stopping ${ours.length} process(es) left by an earlier e2e run that was killed: ${ours.map((c) => `${c.name} (pid ${c.pid})`).join(', ')}.`); killGroups(ours); }
  try { fs.unlinkSync(STATE); } catch { /* none */ }
}
/** Every port the run will use must be free NOW: the first-sign-in stack at +30 and the worker's test inbox at +7 included. Stops at once, naming the port and the process; kills nothing. */
const RUN_PORTS: Array<[string, number]> = [['api', ports.api], ['web', ports.web], ['worker test inbox', ports.api + 7], ['Meta stand-in', ports.api + 8], ['api (first-sign-in stack)', strict.api], ['web (first-sign-in stack)', strict.web]];
async function portFree(port: number): Promise<boolean> {
  if (await new Promise<boolean>((resolve) => { const s = net.connect({ host: '127.0.0.1', port }); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); })) return false;   // something answers
  return new Promise<boolean>((resolve) => { const s = net.createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });   // or something holds it without answering
}
function holder(port: number): string {
  const r = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc'], { encoding: 'utf8' });
  const pid = /^p(\d+)/m.exec(r.stdout ?? '')?.[1], cmd = /^c(.+)/m.exec(r.stdout ?? '')?.[1];
  return pid ? `${cmd ?? 'a process'} (pid ${pid})` : 'a process that could not be named (try: lsof -nP -iTCP:' + port + ' -sTCP:LISTEN)';
}
async function checkPorts() {
  const busy: string[] = [];
  for (const [name, port] of RUN_PORTS) if (!(await portFree(port))) busy.push(`  port ${port} (${name}) is held by ${holder(port)}`);
  if (busy.length) throw new Error(`The e2e run cannot start: a port it needs is already in use.\n${busy.join('\n')}\nStop what holds it (a leftover e2e server, a dev server), or choose other ports with E2E_API_PORT and E2E_WEB_PORT. The runner never stops a process it did not start.`);
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => { console.error(`\n${sig}: stopping everything the e2e run started.`); stopAll(); process.exit(128 + ({ SIGHUP: 1, SIGINT: 2, SIGTERM: 15 } as const)[sig]); });
process.on('exit', stopAll);
process.on('uncaughtException', (e) => { console.error(e); stopAll(); process.exit(1); });
process.on('unhandledRejection', (e) => { console.error(e); stopAll(); process.exit(1); });

/** Starts a process in its own group and records it (pid, group, start time) for the watchdog and for the next start. */
function spawnTracked(name: string, cmd: string, args: string[], o: { env?: Record<string, string>; stdio?: 'inherit' | number } = {}): ChildProcess {
  const stdio = o.stdio === 'inherit' ? 'inherit' : ['ignore', o.stdio ?? 'ignore', o.stdio ?? 'ignore'];
  const c = spawn(cmd, args, { cwd: root, env: { ...env, ...(o.env ?? {}) }, stdio: stdio as never, detached: true });
  children.push(c);
  if (c.pid) { recs.push({ name, pid: c.pid, pgid: c.pid, started: startedAt(c.pid) }); writeState(); }
  return c;
}
const exited = new WeakMap<ChildProcess, number | null>();
function start(name: string, cmd: string, args: string[], over: Record<string, string> = {}) {
  const out = fs.openSync(path.join(logs, `${name}.log`), 'w');
  const c = spawnTracked(name, cmd, args, { env: over, stdio: out });
  c.on('exit', (code) => exited.set(c, code ?? 1));
  return c;
}
/** A step that must succeed (migrate, seed, build): asynchronous, so a signal to the runner is handled while it runs. */
async function sh(name: string, cmd: string, args: string[]) {
  const c = spawnTracked(name, cmd, args, { stdio: 'inherit' });
  const code = await new Promise<number>((resolve) => c.on('exit', (x) => resolve(x ?? 1)));
  const at = recs.findIndex((r) => r.pid === c.pid);
  if (at >= 0) { recs.splice(at, 1); writeState(); }
  if (code !== 0) throw new Error(`${cmd} ${args.join(' ')} failed`);
}
async function waitFor(url: string, name: string, proc: ChildProcess, ms = 240_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (exited.has(proc)) throw new Error(`${name} stopped while starting (exit ${exited.get(proc)}; see e2e/.logs/${name}.log)`);
    try { if ((await fetch(url, { signal: AbortSignal.timeout(3000) })).status < 500) return; } catch (e) { if (process.env.E2E_DEBUG) console.error(name, url, String((e as Error)?.cause ?? e)); /* not up yet (or an answer that never comes: each try is cut after 3 s) */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${name} did not come up at ${url} (see e2e/.logs/${name}.log)`);
}

async function main() {
  // 0. What an earlier killed run left behind (only what it recorded), then every port free: fail at once, before the database is touched.
  sweepStale();
  await checkPorts();
  fs.writeFileSync(STATE, JSON.stringify({ runner: process.pid, runnerStarted: startedAt(process.pid), children: [] }));
  startWatchdog();
  // 1. A fresh database, owned by the app's owner role.
  const admin = new pg.Client({ connectionString: process.env.E2E_ADMIN_URL ?? `postgres://postgres:postgres@127.0.0.1:${pgPort}/postgres` });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${dbName} OWNER spot_owner`);
  await admin.end();
  const own = new pg.Client({ connectionString: dbUrl('spot_owner') });
  await own.connect(); await own.query('ALTER SCHEMA public OWNER TO spot_owner'); await own.end();
  await sh('migrate', 'pnpm', ['exec', 'tsx', 'packages/db/src/migrate.ts']);
  await sh('seed', 'pnpm', ['exec', 'tsx', process.env.E2E_SEED ?? 'e2e/seed.ts']);
  // 2. The web build (CI builds it in an earlier step and sets E2E_SKIP_BUILD).
  if (!process.env.E2E_SKIP_BUILD) await sh('build', 'pnpm', ['--filter', '@spot/web', 'build']);
  // 3. The stack (the ports were checked free at the start).
  const standinProc = start('meta-standin', 'pnpm', ['exec', 'tsx', 'tools/dev/meta-standin/cli.ts']);   // the Meta stand-in (round 4.5): test-only, refused in production
  const api = start('api', 'pnpm', ['--filter', '@spot/api', 'start']);
  start('worker', 'pnpm', ['--filter', '@spot/worker', 'start']);
  const web = start('web', 'pnpm', ['--filter', '@spot/web', 'start']);
  const strictEnv = { API_PORT: String(strict.api), WEB_PORT: String(strict.web), API_URL: `http://127.0.0.1:${strict.api}`, WEB_ORIGIN: E2E_ENV.STRICT_WEB_ORIGIN!, SPOT_TEST_SKIP_STAFF_MFA: '' };
  const apiStrict = start('api-strict', 'pnpm', ['--filter', '@spot/api', 'start'], strictEnv);
  const webStrict = start('web-strict', 'pnpm', ['--filter', '@spot/web', 'start'], strictEnv);
  await Promise.all([waitFor(`${E2E_ENV.META_STANDIN_URL}/__standin/webhooks`, 'meta-standin', standinProc), waitFor(`${E2E_ENV.API_URL}/health`, 'api', api), waitFor(`${E2E_ENV.WEB_ORIGIN}/sign-in`, 'web', web), waitFor(`http://127.0.0.1:${strict.api}/health`, 'api-strict', apiStrict), waitFor(`${E2E_ENV.STRICT_WEB_ORIGIN}/sign-in`, 'web-strict', webStrict)]);
  // Test hook for tools/dev/test-e2e-cleanup.sh: stay up with the stack (or leave at once) instead of running the specs.
  if (process.env.E2E_HOLD_FOR_TEST === 'exit') return 0;
  if (process.env.E2E_HOLD_FOR_TEST) { console.log('E2E_STACK_UP'); await new Promise(() => undefined); }
  // 4. The specs.
  const extra = process.argv.slice(2).filter((a) => a !== '--');
  const named = extra.some((a, i) => !a.startsWith('-') && !['--project', '-j', '--workers', '--grep', '-g', '--reporter', '--retries', '--timeout'].includes(extra[i - 1] ?? '')) || extra.some((a) => a === '-g' || a.startsWith('--grep'));
  const arAll = process.env.E2E_AR === 'all' || named;
  const arSpecs = (JSON.parse(fs.readFileSync(path.join(root, 'e2e/arabic-check.json'), 'utf8')) as { specs: unknown[] }).specs.length;
  console.log(`BROWSER PROJECTS: en (${named ? 'the named specs' : 'every spec'}), ar (${arAll ? (named ? 'the named specs' : 'every spec') : `the short check: ${arSpecs} specs from e2e/arabic-check.json`})`);
  const pw = spawnTracked('playwright', 'pnpm', ['exec', 'playwright', 'test', '-c', 'e2e/playwright.config.ts', ...extra], { stdio: 'inherit', env: { E2E_AR: arAll ? 'all' : 'check' } });
  return await new Promise<number>((resolve) => pw.on('exit', (x) => resolve(x ?? 1)));
}
main().then((code) => { stopAll(); process.exit(code); }, (e) => { console.error(e instanceof Error ? e.message : e); stopAll(); process.exit(1); });
