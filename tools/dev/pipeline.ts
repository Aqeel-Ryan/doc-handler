// The full pipeline in one run: lint, typecheck, unit, the Arabic gate, evals, database, browser (W7: the whole suite in English, a short check of the main screens in Arabic). Stops at the first failure.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { keepAwake } from './keep-awake.ts';

keepAwake();
const arabicSpecs = (JSON.parse(fs.readFileSync(new URL('../../e2e/arabic-check.json', import.meta.url), 'utf8')) as { specs: unknown[] }).specs.length;
const steps: [string, string[]][] = [
  ['lint', ['pnpm', 'lint']],
  ['typecheck', ['pnpm', 'typecheck']],
  ['unit', ['pnpm', 'test:unit']],
  // The Arabic gate (W7): the missing-string test; it also runs inside `unit`, and is named here so the summary shows it ran on its own.
  ['arabic gate (missing-string test)', ['pnpm', 'exec', 'vitest', 'run', '--project', 'unit', 'apps/web/test/i18n-parity.unit.test.ts']],
  // Replays every eval at no live cost; fails when a score is lower than evals/BASELINE.json or a pinned blind-set limit is missed (evals/README.md).
  ['evals', ['pnpm', 'evals']],
  ['database', ['pnpm', 'test:db']],
  [`browser (projects: en = full suite; ar = short check of ${arabicSpecs} main-screen specs)`, ['pnpm', 'test:browser']],
];
const results: string[] = [];
// A signal to the pipeline reaches the step that is running (it was a blocking call before, which held the signal until the step ended): the step stops its own servers (e2e/run.ts), then the pipeline ends.
let running: import('node:child_process').ChildProcess | null = null;
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => { running?.kill(sig); setTimeout(() => process.exit(128), 20_000).unref(); });
for (const [name, cmd] of steps) {
  console.log(`\n=== ${name} ===`);
  const t = Date.now();
  running = spawn(cmd[0]!, cmd.slice(1), { stdio: 'inherit' });
  const status = await new Promise<number | null>((resolve) => running!.on('exit', (code, sig) => resolve(sig ? 128 : code)));
  const secs = ((Date.now() - t) / 1000).toFixed(0);
  if (status !== 0) { console.error(`\nPIPELINE FAILED at ${name} (exit ${status}, ${secs}s)`); process.exit(status ?? 1); }
  results.push(`${name}: ok (${secs}s)`);
}
running = null;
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
