// Browser tests (Playwright, English and Arabic) against a real stack: its own Postgres database (spot_e2e), the API, the
// worker and the built web app. Nothing is mocked; no model is called (LLM_MODE=replay).
//   pnpm test:browser                  builds the web app, creates and migrates the database, seeds it, starts everything, runs the specs
//   E2E_SKIP_BUILD=1 pnpm test:browser reuse the last web build
//   pnpm test:browser -- --headed      extra arguments go to Playwright
// Needs: the Spot containers (pnpm infra:up), and Chrome (or CI's Chromium).
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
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
  REDIS_URL: `redis://127.0.0.1:${process.env.REDIS_PORT ?? 6389}/5`,
  LLM_MODE: 'replay', ANTHROPIC_API_KEY: '',
  MFA_KEY: Buffer.alloc(32, 5).toString('base64'), MAIL_TOKEN_KEY: Buffer.alloc(32, 6).toString('base64'),
  API_PORT: String(ports.api), WEB_PORT: String(ports.web), HOST: '127.0.0.1',
  API_URL: `http://127.0.0.1:${ports.api}`, WEB_ORIGIN: `http://127.0.0.1:${ports.web}`,
  COOKIE_INSECURE_DEV: '1', NEXT_TELEMETRY_DISABLED: '1', TZ: 'UTC', SIGNIN_LIMIT_PER_10_MIN: '2000', SPOT_RATE_LIMIT_SCALE: '20',   // one address signs in and acts far more often than a person (apps/api/src/common/rate-limit.guard.ts)
  // files go to the Spot MinIO container (its development credentials, as in .env.example), in a bucket of their own, so a seeded file can be downloaded in the browser
  S3_ENDPOINT: `http://127.0.0.1:${process.env.S3_PORT ?? 4576}`, S3_REGION: 'me-central-1', S3_BUCKET: 'spot-e2e', S3_ACCESS_KEY: 'spot-dev', S3_SECRET_KEY: 'spot-dev-secret',
  E2E_FAKE_VISION: '1',   // "Read an image" gets a canned reading (no model is called): only this stack sets it
  E2E_FAKE_MAIL: '1',   // a seeded mail's attachment is answered from memory (no mailbox is contacted): only this stack sets it
  E2E_FAKE_AQEEL: '1',   // Aqeel plans a few fixed sentences from memory (no model is called): only this stack sets it
  SPOT_TEST_SKIP_STAFF_MFA: '1',   // the Admin and the Owner must set up two-step sign-in; the seed's logins skip it (refused in production). A spec about it unsets it for itself.
  STRICT_WEB_ORIGIN: `http://127.0.0.1:${strict.web}`,   // the strict stack's address, for the spec that needs it
  E2E_FAKE_SEND: '1',   // the send door keeps mail in memory (GET /__e2e/outbox) instead of sending: only this stack sets it
  // the worker's test inbox (apps/worker/src/e2e-inbox.ts): a mail posted there goes through the real intake as a mailbox poll would; only this stack sets it
  E2E_INBOX_PORT: String(ports.api + 7), E2E_INBOX_URL: `http://127.0.0.1:${ports.api + 7}`,
  TRUSTED_AUTH_SERVERS: 'mx.e2e.test',   // the Authentication-Results the test mails carry are believed only from this server name, as a company names its own mail server
};
// A developer's shell setting never reaches the stack: each dev-only variable is blanked unless set here on purpose.
const env = { ...process.env, ...Object.fromEntries(DEV_ONLY_ENV.filter((k) => !(k in E2E_ENV)).map((k) => [k, ''])), ...E2E_ENV };
const children: ChildProcess[] = [];
const logs = path.join(root, 'e2e/.logs');
fs.mkdirSync(logs, { recursive: true });

function start(name: string, cmd: string, args: string[], over: Record<string, string> = {}) {
  const out = fs.openSync(path.join(logs, `${name}.log`), 'w');
  // Own process group: pnpm starts the real server as a child, and stopping only pnpm would leave that server holding the port.
  const c = spawn(cmd, args, { cwd: root, env: { ...env, ...over }, stdio: ['ignore', out, out], detached: true });
  children.push(c);
  return c;
}
async function waitFor(url: string, name: string, ms = 120_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${name} did not come up at ${url} (see e2e/.logs/${name}.log)`);
}
function stopAll() { for (const c of children) { try { if (c.pid) process.kill(-c.pid, 'SIGTERM'); } catch { /* already gone */ } } }
process.on('SIGINT', () => { stopAll(); process.exit(130); });

async function main() {
  // 1. A fresh database, owned by the app's owner role.
  const admin = new pg.Client({ connectionString: process.env.E2E_ADMIN_URL ?? `postgres://postgres:postgres@127.0.0.1:${pgPort}/postgres` });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${dbName} OWNER spot_owner`);
  await admin.end();
  const sh = (cmd: string, args: string[]) => { const r = spawnSync(cmd, args, { cwd: root, env, stdio: 'inherit' }); if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed`); };
  const own = new pg.Client({ connectionString: dbUrl('spot_owner') });
  await own.connect(); await own.query('ALTER SCHEMA public OWNER TO spot_owner'); await own.end();
  sh('pnpm', ['exec', 'tsx', 'packages/db/src/migrate.ts']);
  sh('pnpm', ['exec', 'tsx', 'e2e/seed.ts']);
  // 2. The web build (CI builds it in an earlier step and sets E2E_SKIP_BUILD).
  if (!process.env.E2E_SKIP_BUILD) sh('pnpm', ['--filter', '@spot/web', 'build']);
  // 3. The stack. A server left over from an earlier run would answer in its place, so refuse to start over one.
  for (const [name, port] of [...Object.entries(ports), ['api', strict.api], ['web', strict.web]] as Array<[string, number]>) {
    if (await fetch(`http://127.0.0.1:${port}/${name === 'api' ? 'health' : 'sign-in'}`).then(() => true, () => false)) throw new Error(`Port ${port} is already in use (${name}). Stop what is listening there, then run again.`);
  }
  start('api', 'pnpm', ['--filter', '@spot/api', 'start']);
  start('worker', 'pnpm', ['--filter', '@spot/worker', 'start']);
  start('web', 'pnpm', ['--filter', '@spot/web', 'start']);
  const strictEnv = { API_PORT: String(strict.api), WEB_PORT: String(strict.web), API_URL: `http://127.0.0.1:${strict.api}`, WEB_ORIGIN: E2E_ENV.STRICT_WEB_ORIGIN!, SPOT_TEST_SKIP_STAFF_MFA: '' };
  start('api-strict', 'pnpm', ['--filter', '@spot/api', 'start'], strictEnv);
  start('web-strict', 'pnpm', ['--filter', '@spot/web', 'start'], strictEnv);
  await Promise.all([waitFor(`${E2E_ENV.API_URL}/health`, 'api'), waitFor(`${E2E_ENV.WEB_ORIGIN}/sign-in`, 'web'), waitFor(`http://127.0.0.1:${strict.api}/health`, 'api-strict'), waitFor(`${E2E_ENV.STRICT_WEB_ORIGIN}/sign-in`, 'web-strict')]);
  // 4. The specs.
  const extra = process.argv.slice(2).filter((a) => a !== '--');
  const r = spawnSync('pnpm', ['exec', 'playwright', 'test', '-c', 'e2e/playwright.config.ts', ...extra], { cwd: root, env, stdio: 'inherit' });
  return r.status ?? 1;
}
main().then((code) => { stopAll(); process.exit(code); }, (e) => { console.error(e); stopAll(); process.exit(1); });
