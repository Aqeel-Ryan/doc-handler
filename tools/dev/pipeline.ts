// The full pipeline in one run: lint, typecheck, unit, database, browser (English and Arabic). Stops at the first failure.
import { spawnSync } from 'node:child_process';
import { keepAwake } from './keep-awake.ts';

keepAwake();
const steps: [string, string[]][] = [
  ['lint', ['pnpm', 'lint']],
  ['typecheck', ['pnpm', 'typecheck']],
  ['unit', ['pnpm', 'test:unit']],
  ['database', ['pnpm', 'test:db']],
  ['browser (en + ar)', ['pnpm', 'test:browser']],
];
const results: string[] = [];
for (const [name, cmd] of steps) {
  console.log(`\n=== ${name} ===`);
  const t = Date.now();
  const r = spawnSync(cmd[0]!, cmd.slice(1), { stdio: 'inherit' });
  const secs = ((Date.now() - t) / 1000).toFixed(0);
  if (r.status !== 0) { console.error(`\nPIPELINE FAILED at ${name} (exit ${r.status}, ${secs}s)`); process.exit(r.status ?? 1); }
  results.push(`${name}: ok (${secs}s)`);
}
// Housekeeping at the end of a good run: test databases of earlier runs that were killed (nothing is running now), and the browser run's reports.
async function housekeeping(): Promise<string> {
  const notes: string[] = [];
  try {
    const { createPool } = await import('../../packages/db/src/index.ts');
    process.env.PG_POOL_MAX = '1';
    const admin = createPool(process.env.TEST_ADMIN_URL ?? `postgres://postgres:postgres@127.0.0.1:${process.env.PG_PORT ?? 5442}/postgres`);
    const left = (await admin.query(`SELECT datname FROM pg_database WHERE datname ~ '^spot_run[0-9a-z]+_test$'`)).rows.map((r) => r.datname as string);
    for (const d of left) await admin.query(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`);
    await admin.end();
    notes.push(`${left.length} leftover test database(s) dropped`);
  } catch (e) { notes.push(`test databases not cleaned: ${(e as Error).message}`); }
  return notes.join('; ');
}
const cleaned = await housekeeping();
console.log(`\nPIPELINE OK\n  ${results.join('\n  ')}\n  housekeeping: ${cleaned}`);
