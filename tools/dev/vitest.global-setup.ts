// Runs once before the DB tests start. Each run gets its OWN empty database (spot_run<time>_test), migrated here
// and dropped afterwards, so nothing is shared between runs and nothing real is ever touched.
// Leftovers of crashed runs (spot_run*_test, over a day old) are dropped: they are this file's own.
import { createPool } from '../../packages/db/src/index.ts';
import { loadEnv } from '../../packages/db/src/env.ts';
import { migrate } from '../../packages/db/src/migrate.ts';
import { keepAwake } from './keep-awake.ts';

const STALE_MS = 24 * 3_600_000;
const small = (url: string) => { const was = process.env.PG_POOL_MAX; process.env.PG_POOL_MAX = '1'; const p = createPool(url); if (was === undefined) delete process.env.PG_POOL_MAX; else process.env.PG_POOL_MAX = was; return p; };
const withDb = (url: string, name: string) => { const u = new URL(url); u.pathname = `/${name}`; return u.toString(); };

export default async function setup() {
  keepAwake();   // a sleeping Mac makes a test "take" minutes (tools/dev/keep-awake.ts)
  loadEnv();
  const owner = process.env.TEST_DATABASE_OWNER_URL ?? process.env.DATABASE_OWNER_URL;
  const app = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!owner || !app) throw new Error('DATABASE_OWNER_URL and DATABASE_URL are needed (copy .env.example to .env and run pnpm infra:up)');
  const admin = process.env.TEST_ADMIN_URL ?? `postgres://postgres:postgres@127.0.0.1:${process.env.PG_PORT ?? 5442}/postgres`;
  const name = `spot_run${Date.now().toString(36)}_test`;
  const adminPool = small(admin);
  for (const r of (await adminPool.query(`SELECT datname FROM pg_database WHERE datname ~ '^spot_run[0-9a-z]+_test$' AND datname <> $1`, [name])).rows) {
    const made = parseInt(String(r.datname).slice('spot_run'.length, -'_test'.length), 36);
    if (Number.isFinite(made) && Date.now() - made > STALE_MS) await adminPool.query(`DROP DATABASE IF EXISTS "${r.datname}" WITH (FORCE)`);
  }
  // round 7.1: spot_operator is a cluster role (migration 0076 needs it to exist); a development cluster made before it existed gets it here
  await adminPool.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'spot_operator') THEN CREATE ROLE spot_operator LOGIN PASSWORD 'spot_operator' NOSUPERUSER NOBYPASSRLS; END IF; END $$`);
  await adminPool.query(`CREATE DATABASE "${name}" OWNER spot_owner`);
  const own = small(withDb(admin, name));
  try { await own.query('ALTER SCHEMA public OWNER TO spot_owner'); } finally { await own.end(); }
  process.env.TEST_DATABASE_OWNER_URL = withDb(owner, name);
  process.env.TEST_DATABASE_URL = withDb(app, name);
  const applied = await migrate(process.env.TEST_DATABASE_OWNER_URL);
  console.log(`test database ${name}: applied ${applied.length} migration(s)`);
  return async () => {
    await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`).catch((e) => console.warn(`[tests] could not drop ${name}: ${(e as Error).message}`));
    await adminPool.end();
  };
}
