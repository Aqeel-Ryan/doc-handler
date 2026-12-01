// Runs once, before any DB test worker starts (vitest.workspace.ts → db project globalSetup).
//
// Each DB test run gets its OWN empty database (marsa_run<time>_test), migrated here, and drops it afterwards. Before this, every run shared marsa_test, whose companies
// were never cleaned up: after thousands of them the tests that loop over every company slowed until some passed 60 seconds, at random, and two runs at once made it worse.
// Nothing existing is deleted by this: marsa_test is left alone. Databases of crashed earlier runs (marsa_run*_test, over a day old) are dropped, because they are this
// file's own leftovers.
//
// If the superuser connection (TEST_ADMIN_URL, else postgres:postgres on PG_PORT) is not available, the run falls back to the shared marsa_test under a lock, as before.
import { createPool } from '../../packages/db/src/index.ts';
import { loadEnv } from '../../packages/db/src/env.ts';
import { migrate } from '../../packages/db/src/migrate.ts';
import { keepAwake } from './keep-awake.ts';

const RUN_LOCK = 727_001;
const STALE_MS = 24 * 3_600_000;
const small = (url: string) => { const was = process.env.PG_POOL_MAX; process.env.PG_POOL_MAX = '1'; const p = createPool(url); if (was === undefined) delete process.env.PG_POOL_MAX; else process.env.PG_POOL_MAX = was; return p; };
const withDb = (url: string, name: string) => { const u = new URL(url); u.pathname = `/${name}`; return u.toString(); };

export default async function setup() {
  keepAwake();   // the machine must not idle-sleep under the run: a sleep shows up as a test that "took" minutes (tools/dev/keep-awake.ts)
  loadEnv();
  const toTest = (url: string | undefined) => {
    if (!url) return url;
    const u = new URL(url);
    if (!u.pathname.endsWith('_test')) u.pathname = `${u.pathname}_test`;
    return u.toString();
  };
  const sharedOwner = process.env.TEST_DATABASE_OWNER_URL ?? toTest(process.env.DATABASE_OWNER_URL);
  if (!sharedOwner || !new URL(sharedOwner).pathname.endsWith('_test')) throw new Error('the DB tests need a *_test database (TEST_DATABASE_OWNER_URL)');
  const sharedApp = process.env.TEST_DATABASE_URL ?? toTest(process.env.DATABASE_URL);

  // 1. A database of this run's own.
  const admin = process.env.TEST_ADMIN_URL ?? process.env.E2E_ADMIN_URL ?? `postgres://postgres:postgres@localhost:${process.env.PG_PORT ?? 5432}/postgres`;
  let adminPool: ReturnType<typeof createPool> | null = null;
  const name = `marsa_run${Date.now().toString(36)}_test`;
  try {
    adminPool = small(admin);
    await adminPool.query('SELECT 1');
    for (const r of (await adminPool.query(`SELECT datname FROM pg_database WHERE datname ~ '^marsa_run[0-9a-z]+_test$' AND datname <> $1`, [name])).rows) {
      const made = parseInt(String(r.datname).slice('marsa_run'.length, -'_test'.length), 36);
      if (Number.isFinite(made) && Date.now() - made > STALE_MS) await adminPool.query(`DROP DATABASE IF EXISTS "${r.datname}" WITH (FORCE)`);
    }
    await adminPool.query(`CREATE DATABASE "${name}" OWNER marsa_owner`);
    const own = small(withDb(admin, name));
    try { await own.query('ALTER SCHEMA public OWNER TO marsa_owner'); } finally { await own.end(); }
  } catch (e) {
    if (adminPool) { await adminPool.end().catch(() => undefined); adminPool = null; }
    console.warn(`[tests] could not make a database for this run (${(e as Error).message.slice(0, 120)}); using the shared marsa_test under a lock.`);
  }

  if (adminPool && sharedApp) {
    process.env.TEST_DATABASE_OWNER_URL = withDb(sharedOwner, name);
    process.env.TEST_DATABASE_URL = withDb(sharedApp, name);
    const applied = await migrate(process.env.TEST_DATABASE_OWNER_URL);
    console.log(`test database ${name}: applied ${applied.length} migration(s)`);
    return async () => {
      await adminPool!.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`).catch((e) => console.warn(`[tests] could not drop ${name}: ${(e as Error).message}`));
      await adminPool!.end();
    };
  }

  // 2. Fallback: the shared database, one run at a time.
  const guard = small(sharedOwner);
  if (!(await guard.query('SELECT pg_try_advisory_lock($1) AS ok', [RUN_LOCK])).rows[0].ok) {
    await guard.end();
    throw new Error('Another DB test run is already using marsa_test. Wait for it to finish: two runs at once make tests time out.');
  }
  const applied = await migrate(sharedOwner);
  if (applied.length) console.log(`test database: applied ${applied.length} migration(s)`);
  return async () => { await guard.end(); };
}
