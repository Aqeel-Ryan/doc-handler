// Purge archived shipments past the company's retention (Settings; default 5 years from archiving) for one tenant.
//   pnpm purge                      dry run: lists what would be deleted, changes nothing
//   pnpm purge --execute            deletes files and document data, keeps a purge_record per shipment
//   pnpm purge --tenant <uuid>      another tenant (default: the dev tenant)
// No roles in Phase 1: this must be restricted to admins before a second user exists (docs/reference/DECISIONS.md D-24).
import { createDeps, InlineQueue, purgeAllDue, purgeCandidates } from '@marsa/module-consistency';
import { loadEnv } from '../../packages/db/src/env.ts';
import { DEV_TENANT_ID } from './seed.ts';

loadEnv();
const args = process.argv.slice(2);
const execute = args.includes('--execute');
const tenantId = args.includes('--tenant') ? args[args.indexOf('--tenant') + 1]! : DEV_TENANT_ID;

const deps = await createDeps({ queue: new InlineQueue() });
const preview = await purgeCandidates(deps, tenantId);
console.log(`retention ${preview.retentionDays} days · ${preview.candidates.length} archived shipment(s) due for purge`);
for (const c of preview.candidates) {
  console.log(`  ${c.reference.padEnd(28)} archived ${c.archived_at.toISOString().slice(0, 10)} by ${c.archived_by ?? '?'} · ${c.documents} document(s), ${c.findings} finding(s)`);
}
if (preview.archivedNotDue.count) console.log(`  (${preview.archivedNotDue.count} more archived, not yet past retention)`);

if (!execute) {
  console.log('\ndry run: nothing deleted. Re-run with --execute to purge.');
} else if (preview.candidates.length) {
  for (const r of await purgeAllDue(deps, tenantId, 'system:purge-cli')) {
    console.log(r.ok ? `purged ${r.reference}: ${r.documents} document(s), ${r.filesDeleted} file(s) deleted${r.filesFailed ? `, ${r.filesFailed} pending retry` : ''}`
      : `FAILED ${r.reference}: ${r.error}`);
  }
}
await deps.db.end();
