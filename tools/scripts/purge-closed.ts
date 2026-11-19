// Permanently deletes the data of closed companies whose retention period has ended (default 30 days after closing).
// Keeps their audit entries and a blanked company record. Dry run unless --yes.
//   pnpm companies:purge                       list what is due
//   pnpm companies:purge --yes                 purge everything due
//   pnpm companies:purge --tenant <id> --now --yes   purge one closed company before its retention ends
import pg from 'pg';
import { purgeTenantData } from '@marsa/db';
import { objectStoreFromEnv } from '@marsa/platform';
import { loadEnv } from '../../packages/db/src/env.ts';

loadEnv();
const url = process.env.DATABASE_OWNER_URL;
if (!url) { console.error('companies:purge refused: DATABASE_OWNER_URL is not set'); process.exit(1); }
const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const yes = process.argv.includes('--yes');
const early = process.argv.includes('--now');
const only = arg('--tenant');
if (early && !only) { console.error('--now needs --tenant <id>'); process.exit(1); }

const owner = new pg.Pool({ connectionString: url });
const store = objectStoreFromEnv();
const due = (await owner.query(
  `SELECT tenant_id, name, status, purge_after FROM tenant_directory
   WHERE status = 'closed' AND ($1::uuid IS NULL OR tenant_id = $1) AND ($2 OR purge_after <= now()) ORDER BY purge_after`, [only ?? null, early])).rows;
if (!due.length) console.log('Nothing is due for purging.');
for (const d of due) {
  console.log(`${d.name} (${d.tenant_id}) closed, purge after ${new Date(d.purge_after).toISOString()}`);
  const counts = await purgeTenantData(owner, d.tenant_id, { dryRun: !yes, purgeObject: (key) => store.purge(key) });
  console.log(`  ${yes ? 'deleted' : 'would delete'}: ${Object.entries(counts).filter(([, n]) => n).map(([t, n]) => `${t} ${n}`).join(', ') || 'no rows'}`);
}
if (due.length && !yes) console.log('\nDry run. Nothing was deleted. Re-run with --yes to delete.');
if (due.length && yes) console.log('\nDone. Partner rate sheets kept with replies were removed from object storage; document files (shared by content hash) are not removed by this script.');
await owner.end();
