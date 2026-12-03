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
console.log(`\nPIPELINE OK\n  ${results.join('\n  ')}`);
