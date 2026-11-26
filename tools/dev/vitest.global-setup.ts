// Runs once, before any DB test worker starts (vitest.workspace.ts → db project globalSetup).
// Every test file also calls migrate(); on an empty database (CI, a new worktree) those parallel first runs
// raced on CREATE TABLE IF NOT EXISTS. Migrating here first leaves them nothing to do.
import { loadEnv } from '../../packages/db/src/env.ts';
import { createPool } from '../../packages/db/src/index.ts';
import { migrate } from '../../packages/db/src/migrate.ts';

// One DB run at a time: two runs share one Postgres, contend for locks and edit shared state (the migration-checksum test), and tests time out
// at random (a full run that takes 3 minutes alone took 23 with another run beside it). The second run now stops at once and says why.
const RUN_LOCK = 727_001;

export default async function setup() {
  loadEnv();
  const toTest = (url: string | undefined) => {
    if (!url) return url;
    const u = new URL(url);
    if (!u.pathname.endsWith('_test')) u.pathname = `${u.pathname}_test`;
    return u.toString();
  };
  const owner = process.env.TEST_DATABASE_OWNER_URL ?? toTest(process.env.DATABASE_OWNER_URL);
  if (!owner || !new URL(owner).pathname.endsWith('_test')) throw new Error('the DB tests need a *_test database (TEST_DATABASE_OWNER_URL)');
  // A pool of one: the advisory lock belongs to this connection and is released when it closes.
  const was = process.env.PG_POOL_MAX;
  process.env.PG_POOL_MAX = '1';
  const guard = createPool(owner);
  if (was === undefined) delete process.env.PG_POOL_MAX; else process.env.PG_POOL_MAX = was;
  if (!(await guard.query('SELECT pg_try_advisory_lock($1) AS ok', [RUN_LOCK])).rows[0].ok) {
    await guard.end();
    throw new Error('Another DB test run is already using marsa_test. Wait for it to finish: two runs at once make tests time out.');
  }
  const applied = await migrate(owner);
  if (applied.length) console.log(`test database: applied ${applied.length} migration(s)`);
  return async () => { await guard.end(); };
}
