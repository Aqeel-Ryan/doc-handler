// End-to-end tests in a real browser (Playwright), against a real stack: Postgres (its own database, marsa_e2e), Redis (its own database number),
// the API, the worker and the built web app. Nothing is mocked; documents are read from the recorded model answers (LLM_MODE=cassette), so no model is called.
//   pnpm e2e                  builds the web app, creates and migrates the database, seeds it, starts everything, runs the specs, stops everything
//   E2E_SKIP_BUILD=1 pnpm e2e reuse the last web build
//   pnpm e2e -- --headed      extra arguments go to Playwright
// Needs: Postgres with the superuser from docker-compose (E2E_ADMIN_URL overrides), Redis, S3 (MinIO on :4566, as docker compose starts it), Chrome (or CI's Chromium).
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { DEV_ONLY_ENV } from '../packages/access/src/dev-env.ts';
import { keepAwake } from '../tools/dev/keep-awake.ts';

keepAwake();   // a long browser run must not be slept under (tools/dev/keep-awake.ts)

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ports = { api: 4100, web: 3100 };
const dbUrl = (user: string) => `postgres://${user}:${user}@localhost:${process.env.PG_PORT ?? 5432}/marsa_e2e`;
export const E2E_ENV: Record<string, string> = {
  DATABASE_OWNER_URL: dbUrl('marsa_owner'), DATABASE_URL: dbUrl('marsa_app'),
  REDIS_URL: `redis://localhost:${process.env.REDIS_PORT ?? 6379}/5`,
  LLM_MODE: 'replay', OCR_MODE: 'cassette', OCR_ENGINE: 'none', MALWARE_SCANNER: 'noop',
  PORT: String(ports.api), WEB_PORT: String(ports.web), HOST: '127.0.0.1',
  API_URL: `http://127.0.0.1:${ports.api}`, WEB_ORIGIN: `http://127.0.0.1:${ports.web}`, TRUSTED_ORIGINS: `http://127.0.0.1:${ports.web}`,
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://localhost:4566', S3_REGION: 'me-central-1', S3_BUCKET: process.env.S3_BUCKET ?? 'marsa-documents',
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? 'marsa-dev', S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? 'marsa-dev-secret', ANTHROPIC_API_KEY: '',
  INBOUND_MAIL_DOMAIN: 'in.e2e.test', INBOUND_WEBHOOK_SECRET: 'e2e-inbound-secret-0123456789abcdef',
  LLM_COST_CEILING_PER_REQUEST: '0.005', SIGNIN_LIMIT_PER_10_MIN: '80', COOKIE_INSECURE_DEV: '1', NEXT_TELEMETRY_DISABLED: '1', TZ: 'UTC',
};
// Dev-only variables (packages/access/src/dev-env.ts) from the developer's shell never reach the stack: each is blanked unless this file sets it on purpose (COOKIE_INSECURE_DEV: the browser talks http to 127.0.0.1).
const env = { ...process.env, ...Object.fromEntries(DEV_ONLY_ENV.filter((k) => !(k in E2E_ENV)).map((k) => [k, ''])), ...E2E_ENV };
const children: ChildProcess[] = [];
const logs = path.join(root, 'e2e/.logs');
fs.mkdirSync(logs, { recursive: true });

function start(name: string, cmd: string, args: string[]) {
  const out = fs.openSync(path.join(logs, `${name}.log`), 'w');
  // Own process group: pnpm starts the real server as a child, and stopping only pnpm would leave that server holding the port.
  const c = spawn(cmd, args, { cwd: root, env, stdio: ['ignore', out, out], detached: true });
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
  const admin = new pg.Client({ connectionString: process.env.E2E_ADMIN_URL ?? `postgres://postgres:postgres@localhost:${process.env.PG_PORT ?? 5432}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS marsa_e2e WITH (FORCE)');
  await admin.query('CREATE DATABASE marsa_e2e OWNER marsa_owner');
  await admin.end();
  const sh = (cmd: string, args: string[]) => { const r = spawnSync(cmd, args, { cwd: root, env, stdio: 'inherit' }); if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed`); };
  sh('pnpm', ['exec', 'tsx', 'packages/db/src/migrate.ts']);
  sh('pnpm', ['exec', 'tsx', 'e2e/seed.ts']);
  // 2. The web build (CI builds it in an earlier step and sets E2E_SKIP_BUILD).
  if (!process.env.E2E_SKIP_BUILD) sh('pnpm', ['--filter', '@marsa/web', 'build']);
  // 3. The stack. A server left over from an earlier run would answer in its place, so refuse to start over one.
  for (const [name, port] of Object.entries(ports)) {
    if (await fetch(`http://127.0.0.1:${port}/${name === 'api' ? 'health' : 'sign-in'}`).then(() => true, () => false)) throw new Error(`Port ${port} is already in use (${name}). Stop what is listening there, then run again.`);
  }
  start('api', 'pnpm', ['--filter', '@marsa/api', 'start']);
  start('worker', 'pnpm', ['--filter', '@marsa/worker', 'start']);
  start('web', 'pnpm', ['--filter', '@marsa/web', 'start']);
  await Promise.all([waitFor(`${E2E_ENV.API_URL}/health`, 'api'), waitFor(`${E2E_ENV.WEB_ORIGIN}/sign-in`, 'web')]);
  // 4. The specs.
  const extra = process.argv.slice(2).filter((a) => a !== '--');
  const r = spawnSync('pnpm', ['exec', 'playwright', 'test', '-c', 'e2e/playwright.config.ts', ...extra], { cwd: root, env, stdio: 'inherit' });
  return r.status ?? 1;
}
main().then((code) => { stopAll(); process.exit(code); }, (e) => { console.error(e); stopAll(); process.exit(1); });
