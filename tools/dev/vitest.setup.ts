// Runs before every test file (vitest.workspace.ts setupFiles).
// 1. Tests never touch the app database: DATABASE_URL / DATABASE_OWNER_URL point at a *_test database
//    (the db project's globalSetup makes a fresh one per run). A name not ending in _test is refused.
// 2. Tests never call a live model or mailbox unless SPOT_RECORD=1: the model mode is forced to replay and
//    fetch to any non-local host throws.
import { DEV_ONLY_ENV } from './dev-env.ts';
import { loadEnv } from '../../packages/db/src/env.ts';

loadEnv();

const toTestDb = (url: string | undefined) => {
  if (!url) return url;
  const u = new URL(url);
  if (!u.pathname.endsWith('_test')) u.pathname = `${u.pathname}_test`;
  return u.toString();
};
const appUrl = process.env.TEST_DATABASE_URL ?? toTestDb(process.env.DATABASE_URL);
const ownerUrl = process.env.TEST_DATABASE_OWNER_URL ?? toTestDb(process.env.DATABASE_OWNER_URL);
if (appUrl) process.env.DATABASE_URL = appUrl;
if (ownerUrl) process.env.DATABASE_OWNER_URL = ownerUrl;
for (const k of ['DATABASE_URL', 'DATABASE_OWNER_URL'] as const) {
  const v = process.env[k];
  if (v && !new URL(v).pathname.endsWith('_test')) throw new Error(`${k} must name a *_test database during tests`);
}
for (const k of DEV_ONLY_ENV) process.env[k] = '';
process.env.NODE_ENV = 'test';
// Admin and Owner accounts need a second sign-in factor (packages/access/src/mfa.ts, staffMfaEnforced); tests that are not about it run without. The tests about it delete this.
process.env.SPOT_TEST_SKIP_STAFF_MFA = '1';
process.env.SIGNIN_LIMIT_PER_10_MIN = '100000';
process.env.SPOT_RATE_LIMIT_SCALE = '1000';   // the route limits (apps/api/src/common/rate-limit.guard.ts); apps/api/test/limits.db.test.ts puts it back to 1
// Fixed keys for tests only (32 bytes, base64).
process.env.MFA_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.MAIL_TOKEN_KEY = Buffer.alloc(32, 9).toString('base64');
process.env.LEARNING_KEY = Buffer.alloc(32, 11).toString('base64');
process.env.FILE_KEY = Buffer.alloc(32, 14).toString('base64');   // round 5.2: seals every stored file

if (process.env.SPOT_RECORD !== '1') {
  process.env.LLM_MODE = 'replay';
  process.env.ANTHROPIC_API_KEY = '';
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  delete process.env.MICROSOFT_CLIENT_ID;
  delete process.env.MICROSOFT_CLIENT_SECRET;
  const realFetch = globalThis.fetch;
  const LOCAL = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (!LOCAL.has(url.hostname)) throw new Error(`live network call to ${url.hostname} refused in tests (set SPOT_RECORD=1 to record)`);
    return realFetch(input, init);
  }) as typeof fetch;
}
