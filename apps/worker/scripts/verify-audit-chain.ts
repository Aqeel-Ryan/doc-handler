// Verifies the audit log's hash chain (D-58). Reads only.
//   pnpm audit:verify [--tenant <id>] [--incremental] [--checkpoint]
// Full walk of the chain by default; --incremental starts after the last checkpoint; --checkpoint records a clean result as a checkpoint.
// Exit code 1 if any company's chain has a break, naming the link and kind (never the content of an entry).
import { createPool } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { verifyAllChains } from '@marsa/kernel';

loadEnv();
const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const db = createPool();
try {
  const reps = await verifyAllChains(db, { tenant: arg('--tenant'), fromCheckpoint: process.argv.includes('--incremental'), recordCheckpoint: process.argv.includes('--checkpoint') });
  for (const r of reps.filter((x) => x.headSeq > 0 || !x.ok)) {
    console.log(`${r.tenantId}  links checked ${r.links} (from ${r.checkedFromSeq}), head ${r.headSeq} ${r.headHash?.slice(0, 16) ?? ''}  ${r.ok ? 'OK' : `BROKEN (${r.breaks.length})`}`);
    for (const b of r.breaks.slice(0, 20)) console.log(`    ${b.kind}${b.seq ? ` link ${b.seq}` : ''}${b.entryId ? ` entry ${b.entryId}` : ''}: ${b.detail}`);
  }
  const bad = reps.filter((r) => !r.ok).length;
  console.log(`${reps.length} compan${reps.length === 1 ? 'y' : 'ies'}, ${bad} with a break`);
  if (bad) process.exitCode = 1;
} finally { await db.end(); }
