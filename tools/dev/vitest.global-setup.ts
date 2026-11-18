// Runs once, before any DB test worker starts (vitest.workspace.ts → db project globalSetup).
// Every test file also calls migrate(); on an empty database (CI, a new worktree) those parallel first runs
// raced on CREATE TABLE IF NOT EXISTS. Migrating here first leaves them nothing to do.
import { loadEnv } from '../../packages/db/src/env.ts';
import { migrate } from '../../packages/db/src/migrate.ts';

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
  const applied = await migrate(owner);
  if (applied.length) console.log(`test database: applied ${applied.length} migration(s)`);
}
