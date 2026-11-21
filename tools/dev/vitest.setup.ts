// Runs before every test file (vitest.workspace.ts → setupFiles).
//
// 1. Tests never touch the app database: DATABASE_URL / DATABASE_OWNER_URL point at marsa_test
//    (TEST_DATABASE_URL / TEST_DATABASE_OWNER_URL override). A database name not ending in _test is refused.
// 2. Tests never call a live model, OCR sidecar or mailbox unless MARSA_RECORD=1: model and OCR modes are
//    forced to cassette, and fetch to any non-local host throws.
import { DEV_ONLY_ENV } from '../../packages/access/src/dev-env.ts';
import { loadEnv } from '../../packages/db/src/env.ts';

loadEnv();

const toTestDb = (url: string | undefined) => {
  if (!url) return url;
  const u = new URL(url);
  if (!u.pathname.endsWith('_test')) u.pathname = `${u.pathname}_test`;
  return u.toString();
};
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? toTestDb(process.env.DATABASE_URL);
process.env.DATABASE_OWNER_URL = process.env.TEST_DATABASE_OWNER_URL ?? toTestDb(process.env.DATABASE_OWNER_URL);
for (const k of ['DATABASE_URL', 'DATABASE_OWNER_URL'] as const) {
  const v = process.env[k];
  if (v && !new URL(v).pathname.endsWith('_test')) throw new Error(`${k} must name a *_test database during tests`);
}
// 4. Dev-only variables (packages/access/src/dev-env.ts) are overridden here, before EVERY test file, so neither the developer's shell (`export COOKIE_INSECURE_DEV=1`) nor an earlier
//    test file in the same process can change a result. Set to '' rather than deleted: a later loadEnv() never overwrites a variable that is set. The probe test
//    (apps/api/test/test-env-probe.unit.test.ts) fails if any of them is set.
for (const k of DEV_ONLY_ENV) process.env[k] = '';
process.env.NODE_ENV = 'test';
process.env.SIGNIN_LIMIT_PER_10_MIN = '100000';
// A fixed key for the two-step sign-in secrets, for tests only (32 bytes, base64).
process.env.MFA_KEY = Buffer.alloc(32, 7).toString('base64');

if (process.env.MARSA_RECORD !== '1') {
  process.env.LLM_MODE = 'cassette';
  process.env.OCR_MODE = 'cassette';
  process.env.ANTHROPIC_API_KEY = '';
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  // Tests make their own mailbox key; the real one in .env is never used (or exposed) by a test.
  // Blank rather than deleted: a later loadEnv() (testkit) never overwrites a variable that is set.
  process.env.MAIL_TOKEN_KEY = '';
  process.env.MAIL_EXTRA_CA = '';
  const realFetch = globalThis.fetch;
  const LOCAL = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (!LOCAL.has(url.hostname)) {
      throw new Error(`live network call to ${url.hostname} refused in tests (set MARSA_RECORD=1 to record)`);
    }
    return realFetch(input, init);
  }) as typeof fetch;
}

// 3. A company that registers is put on the trial plan (one user, 25 requests). Tests that are not about billing register companies and invite people, so the trial is off for them;
//    the billing tests switch it on (REGISTER_TRIAL=on) and test it.
process.env.REGISTER_TRIAL ??= 'off';
