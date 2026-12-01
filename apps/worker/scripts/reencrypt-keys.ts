// Key rotation (D-57). Shows which key seals each encrypted value, and moves every value to the active key.
//   pnpm keys:status                                  how many values each key seals (opens nothing)
//   pnpm keys:reencrypt [--tenant <id>] [--yes]       dry run unless --yes; exit code 1 if any value could not be opened
// Set the new key first (MFA_KEYS / MAIL_TOKEN_KEYS and *_ACTIVE, see docs/guides/runbooks.md section 3), then run this, then drop the old key.
import { createPool } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { keyStatus, reencryptAll } from '@marsa/kernel';

loadEnv();
const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const db = createPool();
try {
  if (process.argv.includes('--status')) {
    const rows = await keyStatus(db, { tenant: arg('--tenant') });
    if (!rows.length) console.log('no encrypted values stored');
    for (const r of rows) console.log(`${r.table}.${r.column}\tkey ${r.keyId}\t${r.count}`);
  } else {
    const yes = process.argv.includes('--yes');
    const r = await reencryptAll(db, process.env, { dryRun: !yes, tenant: arg('--tenant') });
    console.log(`${yes ? 'REWROTE' : 'dry run, would rewrite'} ${r.rewritten} of ${r.scanned} values (${r.alreadyCurrent} already on the active key, ${r.changedMeanwhile} changed while running, ${r.failed.length} could not be opened)`);
    for (const f of r.failed) console.log(`  not opened: ${f.table}.${f.column} ${f.id}: ${f.reason}`);
    if (r.failed.length) process.exitCode = 1;
  }
} finally { await db.end(); }
